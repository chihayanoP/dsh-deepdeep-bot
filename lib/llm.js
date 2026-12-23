export class ModelError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'ModelError';
    this.code = code;
  }
}

function describeFailure(reason) {
  const failure = reason?.failure;
  if (!failure) return '未知错误';
  const code = typeof failure.code === 'string' ? failure.code : '';
  const detail = typeof failure.message === 'string' ? failure.message.trim().slice(0, 240) : '';
  return [code, detail].filter(Boolean).join('：') || '未知错误';
}

function errorMessage(error) {
  return typeof error?.message === 'string' && error.message ? error.message : String(error ?? '未知错误');
}

function labelOf(provider, model) {
  return `${provider} / ${model}`;
}

function fixedSelection(selection) {
  const provider = typeof selection?.provider === 'string' ? selection.provider.trim() : '';
  const model = typeof selection?.model === 'string' ? selection.model.trim() : '';
  return provider && model ? { provider, model } : null;
}

function providerIdOf(item) {
  if (typeof item === 'string') return item;
  const id = item?.id ?? item?.provider;
  return typeof id === 'string' ? id : '';
}

/**
 * The only bridge from this plugin to the user's configured DSH models. It
 * never reads, stores, or asks for a separate model credential.
 */
export class DshModelAdapter {
  constructor(ctx) {
    this.ctx = ctx;
  }

  #requireLlm() {
    const llm = this.ctx.get?.('llm');
    if (!llm) throw new ModelError('MODEL_UNAVAILABLE', 'DSH 模型服务当前不可用，无法按人设生成回复');
    return llm;
  }

  /**
   * Describe the registered Harness providers and their advertised models,
   * including user-added routes such as a custom SiliconFlow provider.
   */
  async listCatalog() {
    const llm = this.ctx.get?.('llm');
    const catalog = { default: null, models: [], errors: [] };
    const defaultModel = this.ctx.get?.('agentDefaultModel');
    if (defaultModel) {
      try {
        const selection = defaultModel.currentSelection();
        if (selection?.provider && selection?.model) {
          const provider = String(selection.provider).trim();
          const model = String(selection.model).trim();
          if (provider && model) catalog.default = { provider, model, label: labelOf(provider, model) };
        }
      } catch (error) {
        catalog.errors.push(`无法读取 DSH 默认模型：${errorMessage(error)}`);
      }
    }
    if (!llm) {
      catalog.errors.push('DSH 模型服务当前不可用');
      return catalog;
    }
    let providers;
    try {
      providers = await llm.listProviders();
    } catch (error) {
      catalog.errors.push(`无法读取模型提供方：${errorMessage(error)}`);
      return catalog;
    }
    if (!Array.isArray(providers) || typeof llm.listModels !== 'function') return catalog;
    const seenProviders = new Set();
    for (const item of providers) {
      const provider = providerIdOf(item);
      if (!provider || seenProviders.has(provider)) continue;
      seenProviders.add(provider);
      const providerName = typeof item?.name === 'string' && item.name.trim() ? item.name.trim() : provider;
      let models;
      try {
        models = await llm.listModels(provider);
      } catch (error) {
        catalog.errors.push(`${providerName}（${provider}）：${errorMessage(error)}`);
        continue;
      }
      if (!Array.isArray(models)) continue;
      for (const model of models) {
        if (!model || typeof model.id !== 'string' || model.id === '') continue;
        const entry = {
          provider,
          providerName,
          id: model.id,
          name: typeof model.name === 'string' && model.name.trim() ? model.name.trim() : model.id,
        };
        if (Array.isArray(model.inputModalities)) entry.inputModalities=model.inputModalities.filter(v=>v==='text'||v==='image');
        if (typeof model.description === 'string' && model.description.trim()) entry.description = model.description.trim();
        const badgeText = typeof model.badge?.text === 'string'
          ? model.badge.text
          : model.badge?.text?.['zh-cn'] ?? model.badge?.text?.zh ?? model.badge?.text?.en;
        if (typeof badgeText === 'string' && badgeText) entry.badge = { text: badgeText, tone: typeof model.badge?.tone === 'string' ? model.badge.tone : 'neutral' };
        catalog.models.push(entry);
      }
    }
    return catalog;
  }

  /**
   * Resolve either the configured fixed provider/model or the Harness default.
   * @param {{ provider: string, model: string } | undefined} selection
   */
  async inspect(selection) {
    const llm = this.#requireLlm();
    const fixed = fixedSelection(selection);
    const target = fixed ? { ...fixed, source: 'fixed' } : await this.#defaultSelection();
    let providers;
    try {
      providers = await llm.listProviders();
    } catch {
      providers = undefined;
    }
    if (Array.isArray(providers) && !providers.some((item) => providerIdOf(item) === target.provider)) {
      const reason = fixed
        ? `机器人选择的模型提供方 ${target.provider} 当前不可用`
        : `DSH 默认模型提供方 ${target.provider} 当前不可用`;
      throw new ModelError('MODEL_UNAVAILABLE', `${reason}，请检查 DSH 模型配置或登录状态`);
    }
    if (fixed && typeof llm.resolveModelInfo === 'function') {
      try {
        await llm.resolveModelInfo(target.provider, target.model);
      } catch (error) {
        throw new ModelError('MODEL_UNAVAILABLE', `机器人选择的模型 ${labelOf(target.provider, target.model)} 当前不可用：${errorMessage(error)}`);
      }
    }
    return { ...target, label: labelOf(target.provider, target.model) };
  }

  async #defaultSelection() {
    const defaultModel = this.ctx.get?.('agentDefaultModel');
    if (!defaultModel) throw new ModelError('MODEL_UNAVAILABLE', 'DSH 尚未提供默认模型选择');
    let selection;
    try {
      selection = defaultModel.currentSelection();
    } catch (error) {
      throw new ModelError('MODEL_UNAVAILABLE', `无法读取 DSH 默认模型：${error.message}`);
    }
    if (!selection?.provider || !selection?.model) throw new ModelError('MODEL_UNAVAILABLE', 'DSH 尚未配置默认模型，请先在 DSH 中选择模型');
    return { provider: String(selection.provider), model: String(selection.model), source: 'default' };
  }

  async check(selection) {
    await this.inspect(selection);
    return true;
  }

  async generate(options) { return this.#generate(options); }

  async generateVision(options) {
    if (!fixedSelection(options.selection) || typeof options.imageLoader!=='function') throw new ModelError('VISION_UNAVAILABLE','未明确选择视觉模型');
    return this.#generate(options);
  }

  async #generate({ system, user, maxTokens = 512, maxOutputChars, signal, selection, imageLoader, assertAllowed }) {
    const llm = this.ctx.get?.('llm');
    if (!llm) throw new ModelError('MODEL_UNAVAILABLE', 'DSH 模型服务当前不可用，无法按人设生成回复');
    let info;
    try { info=await this.inspect(selection); }
    catch(error) { if (imageLoader && !signal?.aborted) throw new ModelError('VISION_UNAVAILABLE','视觉模型当前不可用'); throw error; }
    if (signal?.aborted) throw new ModelError('ABORTED', '生成已取消');
    if(imageLoader) { try {assertAllowed?.();} catch {throw new ModelError('VISION_UNAVAILABLE','视觉配置已变化');} }
    let prepared;
    try {
      prepared = await llm.prepareCall({ provider: info.provider, model: info.model }, signal, (controls, model) => {
        const lowest = model.reasoning?.efforts?.[0]?.id;
        return { ...controls, ...(lowest !== undefined ? { reasoningEffort: lowest } : {}), maxTokens };
      });
    } catch (error) {
      if (signal?.aborted) throw new ModelError('ABORTED', '生成已取消');
      if (imageLoader) throw new ModelError('VISION_UNAVAILABLE','视觉模型准备失败');
      throw new ModelError('MODEL_CALL', `无法调用模型 ${info.label}：${error?.message || '准备请求失败'}`);
    }
    const content=[{type:'text',text:user}];
    if (imageLoader) {
      if (!prepared.inputModalities?.includes('image')) throw new ModelError('VISION_UNAVAILABLE','当前视觉模型未声明图片输入能力');
      const attachments=this.ctx.get?.('attachments');
      if (typeof attachments?.saveImages!=='function') throw new ModelError('VISION_UNAVAILABLE','当前 DSH 不提供图片附件能力');
      try {
        assertAllowed?.();
        const image=await imageLoader();
        assertAllowed?.();
        if (signal?.aborted) throw new Error('已取消');
        const refs=await attachments.saveImages([image]);
        assertAllowed?.();
        if (!Array.isArray(refs) || refs.length!==1 || !refs[0]?.attachmentId) throw new Error('图片附件未返回有效引用');
        content.push({type:'image',attachment:refs[0]});
      } catch {
        if (signal?.aborted) throw new ModelError('ABORTED','生成已取消');
        throw new ModelError('VISION_UNAVAILABLE','图片下载、校验或附件准备失败');
      }
      if (signal?.aborted) throw new ModelError('ABORTED','生成已取消');
    }
    let text = '';
    let finish;
    try {
      for await (const chunk of prepared.stream({
        ...prepared.config,
        messages: [{ role: 'user', content }],
        system,
        signal,
      })) {
        if (chunk?.type === 'text-delta' && typeof chunk.text === 'string') {
          if (Number.isFinite(maxOutputChars) && text.length + chunk.text.length > maxOutputChars) throw new ModelError('MODEL_OUTPUT', '模型返回超过请求的字符上限');
          text += chunk.text;
        }
        else if (chunk?.type === 'finish') finish = chunk.reason;
      }
    } catch (error) {
      if (signal?.aborted) throw new ModelError('ABORTED', '生成已取消');
      if(imageLoader) throw new ModelError('MODEL_CALL','视觉模型调用失败，未自动重试');
      throw new ModelError('MODEL_CALL', `模型 ${info.label} 调用失败：${error?.message || '流式请求异常'}`);
    }
    if (signal?.aborted) throw new ModelError('ABORTED', '生成已取消');
    if (!finish) throw new ModelError('MODEL_CALL', `模型 ${info.label} 没有返回结束状态`);
    if (finish.kind === 'error') throw new ModelError('MODEL_CALL', imageLoader ? '视觉模型返回失败，未自动重试' : `模型 ${info.label} 调用失败：${describeFailure(finish)}`);
    if (finish.kind === 'aborted') throw new ModelError('ABORTED', '生成已取消');
    if (finish.kind !== 'stop') throw new ModelError('MODEL_OUTPUT', `模型 ${info.label} 未正常完成输出（${finish.kind}）`);
    return text;
  }
}
