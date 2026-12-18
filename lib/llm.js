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

/**
 * The only bridge from this plugin to the user's configured DSH models. It
 * never reads, stores, or asks for a separate model credential.
 */
export class DshModelAdapter {
  constructor(ctx) {
    this.ctx = ctx;
  }

  async inspect() {
    const llm = this.ctx.get?.('llm');
    const defaultModel = this.ctx.get?.('agentDefaultModel');
    if (!llm) throw new ModelError('MODEL_UNAVAILABLE', 'DSH 模型服务当前不可用，无法按人设生成回复');
    if (!defaultModel) throw new ModelError('MODEL_UNAVAILABLE', 'DSH 尚未提供默认模型选择');
    let selection;
    try {
      selection = defaultModel.currentSelection();
    } catch (error) {
      throw new ModelError('MODEL_UNAVAILABLE', `无法读取 DSH 默认模型：${error.message}`);
    }
    if (!selection?.provider || !selection?.model) throw new ModelError('MODEL_UNAVAILABLE', 'DSH 尚未配置默认模型，请先在 DSH 中选择模型');
    let providers;
    try {
      providers = await llm.listProviders();
    } catch {
      providers = undefined;
    }
    if (Array.isArray(providers) && !providers.some((item) => item.id === selection.provider || item.provider === selection.provider)) {
      throw new ModelError('MODEL_UNAVAILABLE', `DSH 默认模型提供方 ${selection.provider} 当前不可用，请检查模型配置或登录状态`);
    }
    return { provider: selection.provider, model: selection.model, label: `${selection.provider} / ${selection.model}` };
  }

  async check() {
    await this.inspect();
    return true;
  }

  async generate({ system, user, maxTokens = 512, signal }) {
    const llm = this.ctx.get?.('llm');
    const info = await this.inspect();
    if (signal?.aborted) throw new ModelError('ABORTED', '生成已取消');
    let prepared;
    try {
      prepared = await llm.prepareCall({ provider: info.provider, model: info.model }, signal, (controls, model) => {
        const lowest = model.reasoning?.efforts?.[0]?.id;
        return { ...controls, ...(lowest !== undefined ? { reasoningEffort: lowest } : {}), maxTokens };
      });
    } catch (error) {
      if (signal?.aborted) throw new ModelError('ABORTED', '生成已取消');
      throw new ModelError('MODEL_CALL', `无法调用 DSH 默认模型 ${info.label}：${error?.message || '准备请求失败'}`);
    }
    let text = '';
    let finish;
    try {
      for await (const chunk of prepared.stream({
        ...prepared.config,
        messages: [{ role: 'user', content: [{ type: 'text', text: user }] }],
        system,
        signal,
      })) {
        if (chunk?.type === 'text-delta' && typeof chunk.text === 'string') text += chunk.text;
        else if (chunk?.type === 'finish') finish = chunk.reason;
      }
    } catch (error) {
      if (signal?.aborted) throw new ModelError('ABORTED', '生成已取消');
      throw new ModelError('MODEL_CALL', `DSH 默认模型调用失败：${error?.message || '流式请求异常'}`);
    }
    if (signal?.aborted) throw new ModelError('ABORTED', '生成已取消');
    if (!finish) throw new ModelError('MODEL_CALL', 'DSH 默认模型没有返回结束状态');
    if (finish.kind === 'error') throw new ModelError('MODEL_CALL', `DSH 默认模型调用失败：${describeFailure(finish)}`);
    if (finish.kind === 'aborted') throw new ModelError('ABORTED', '生成已取消');
    if (finish.kind !== 'stop') throw new ModelError('MODEL_OUTPUT', `DSH 默认模型未正常完成输出（${finish.kind}）`);
    return text;
  }
}
