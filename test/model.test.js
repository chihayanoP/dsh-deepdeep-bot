import test from 'node:test';
import assert from 'node:assert/strict';
import { DshModelAdapter, ModelError } from '../lib/llm.js';
import { createGateway, createHarness, waitFor } from './helpers.js';

function fakeContext({ defaultSelection = { provider: 'deepseek-account', model: 'deepseek-flash' }, defaultThrows = false, providers = [{ id: 'deepseek-account', name: 'DeepSeek' }, { id: 'sili', name: '硅基流动' }], catalog = {} } = {}) {
  const calls = { listed: [], resolved: [], prepared: [], streams: [] };
  const known = new Map();
  for (const [provider, models] of Object.entries(catalog)) {
    if (!Array.isArray(models)) continue;
    for (const model of models) known.set(`${provider}/${model.id}`, model);
  }
  const llm = {
    async listProviders() { return providers.map((item) => typeof item === 'string' ? { id: item, name: item } : { ...item }); },
    async listModels(provider) {
      calls.listed.push(provider);
      const models = catalog[provider];
      if (models instanceof Error) throw models;
      return models ?? [];
    },
    async resolveModelInfo(provider, model) {
      calls.resolved.push([provider, model]);
      if (!known.has(`${provider}/${model}`)) throw new Error(`模型 ${provider} / ${model} 不存在`);
      return { provider, id: model, name: model };
    },
    async prepareCall(config, signal, configure) {
      const controls = configure ? configure({ maxTokens: 999, reasoningEffort: 'high' }, { reasoning: { efforts: [{ id: 'low', name: 'Low' }, { id: 'high', name: 'High' }] } }) : {};
      calls.prepared.push({ config, signal, controls });
      return {
        config: { ...config, ...controls },
        async *stream(options) {
          calls.streams.push(options);
          yield { type: 'reasoning-delta', text: '只应留在思考里的内容' };
          yield { type: 'text-delta', text: '你好' };
          yield { type: 'text-delta', text: '呀' };
          yield { type: 'finish', reason: { kind: 'stop' } };
        },
      };
    },
  };
  const ctx = {
    get(name) {
      if (name === 'llm') return llm;
      if (name === 'agentDefaultModel') {
        if (defaultSelection === null) return undefined;
        return { currentSelection() { if (defaultThrows) throw new Error('尚未初始化'); return defaultSelection; } };
      }
      return undefined;
    },
  };
  return { ctx, llm, calls };
}

test('model catalog lists built-in Harness providers and custom providers without dropping working ones on partial failure', async () => {
  const { ctx, calls } = fakeContext({
    catalog: {
      'deepseek-account': [{ provider: 'deepseek-account', id: 'deepseek-flash', name: 'DeepSeek Flash' }, { provider: 'deepseek-account', id: 'deepseek-v4', name: 'DeepSeek V4' }],
      sili: [{ provider: 'sili', id: 'Qwen/Qwen3-8B', name: 'Qwen3-8B', description: '硅基流动直连模型', badge: { text: { en: 'Custom', 'zh-cn': '自定义' }, tone: 'info' } }],
      broken: new Error('提供方配置有误'),
    },
    providers: [{ id: 'deepseek-account', name: 'DeepSeek' }, { id: 'sili', name: '硅基流动' }, { id: 'broken', name: '失效提供方' }],
  });
  const adapter = new DshModelAdapter(ctx);
  const catalog = await adapter.listCatalog();
  assert.deepEqual(calls.listed, ['deepseek-account', 'sili', 'broken']);
  assert.equal(catalog.default.provider, 'deepseek-account');
  assert.equal(catalog.default.label, 'deepseek-account / deepseek-flash');
  assert.deepEqual(catalog.models.map((item) => `${item.provider}/${item.id}`), ['deepseek-account/deepseek-flash', 'deepseek-account/deepseek-v4', 'sili/Qwen/Qwen3-8B']);
  assert.equal(catalog.models[2].providerName, '硅基流动');
  assert.equal(catalog.models[2].description, '硅基流动直连模型');
  assert.deepEqual(catalog.models[2].badge, { text: '自定义', tone: 'info' });
  assert.equal(catalog.errors.length, 1);
  assert.match(catalog.errors[0], /失效提供方.*提供方配置有误/);

  const failingDefault = fakeContext({ defaultThrows: true, catalog: { 'deepseek-account': [{ id: 'deepseek-flash', name: 'DeepSeek Flash' }] }, providers: ['deepseek-account'] });
  const partial = await new DshModelAdapter(failingDefault.ctx).listCatalog();
  assert.equal(partial.default, null);
  assert.equal(partial.models.length, 1);
  assert.match(partial.errors[0], /无法读取 DSH 默认模型/);
});

test('adapter follows the Harness default unless a fixed provider/model is supplied, and resolves both through the LLM service', async () => {
  const catalog = { 'deepseek-account': [{ id: 'deepseek-flash', name: 'DeepSeek Flash' }], sili: [{ id: 'Qwen/Qwen3-8B', name: 'Qwen/Qwen3-8B' }] };
  const { ctx, calls } = fakeContext({ catalog });
  const adapter = new DshModelAdapter(ctx);
  const byDefault = await adapter.inspect();
  assert.deepEqual(byDefault, { provider: 'deepseek-account', model: 'deepseek-flash', source: 'default', label: 'deepseek-account / deepseek-flash' });
  assert.equal(calls.resolved.length, 0);

  const fixed = await adapter.inspect({ provider: ' sili ', model: ' Qwen/Qwen3-8B ' });
  assert.deepEqual(fixed, { provider: 'sili', model: 'Qwen/Qwen3-8B', source: 'fixed', label: 'sili / Qwen/Qwen3-8B' });
  assert.deepEqual(calls.resolved, [['sili', 'Qwen/Qwen3-8B']]);

  const text = await adapter.generate({ system: '系统提示', user: '群聊消息', maxTokens: 321, selection: { provider: 'sili', model: 'Qwen/Qwen3-8B' } });
  assert.equal(text, '你好呀');
  assert.equal(calls.prepared[0].config.provider, 'sili');
  assert.equal(calls.prepared[0].config.model, 'Qwen/Qwen3-8B');
  assert.equal(calls.prepared[0].controls.reasoningEffort, 'low');
  assert.equal(calls.prepared[0].controls.maxTokens, 321);
  assert.equal(calls.streams[0].reasoningEffort, 'low');
  assert.equal(calls.streams[0].maxTokens, 321);
  assert.equal(calls.streams[0].system, '系统提示');
  assert.equal(calls.streams[0].messages[0].content[0].text, '群聊消息');

  const withoutDefaultService = fakeContext({ defaultSelection: null, catalog });
  const pinnedOnly = await new DshModelAdapter(withoutDefaultService.ctx).inspect({ provider: 'sili', model: 'Qwen/Qwen3-8B' });
  assert.equal(pinnedOnly.label, 'sili / Qwen/Qwen3-8B');
});

test('adapter rejects a fixed model whose provider or exact model is unavailable with an actionable error', async () => {
  const { ctx } = fakeContext({ providers: [{ id: 'sili', name: '硅基流动' }], catalog: { sili: [{ id: 'Qwen/Qwen3-8B', name: 'Qwen/Qwen3-8B' }] } });
  const adapter = new DshModelAdapter(ctx);
  await assert.rejects(adapter.inspect({ provider: 'missing', model: 'x' }), (error) => error instanceof ModelError && error.code === 'MODEL_UNAVAILABLE' && /机器人选择的模型提供方 missing 当前不可用/.test(error.message));
  await assert.rejects(adapter.inspect({ provider: 'sili', model: 'Qwen/Qwen3.5-4B' }), (error) => error instanceof ModelError && error.code === 'MODEL_UNAVAILABLE' && /sili \/ Qwen\/Qwen3\.5-4B 当前不可用/.test(error.message));
  const noLlm = { get() { return undefined; } };
  await assert.rejects(new DshModelAdapter(noLlm).inspect({ provider: 'sili', model: 'Qwen/Qwen3-8B' }), (error) => error instanceof ModelError && error.code === 'MODEL_UNAVAILABLE');
});

test('bot runtime uses the pinned model for replies and memory summaries, then applies a live switch without restarting', async () => {
  const gateway = await createGateway({ loginQQ: '10001' });
  const harness = createHarness(gateway, {
    config: { probabilityPercent: 0, modelProvider: 'sili', modelId: 'Qwen/Qwen3-8B' },
    runtimeOptions: { rawMaxMessages: 1, summaryBatchMessages: 1, rawRetentionMs: 60_000, summaryRetryMs: 5000 },
  });
  try {
    const started = await harness.runtime.start();
    assert.equal(started.ok, true, JSON.stringify(started.error));
    assert.equal(harness.runtime.modelLabel, 'sili / Qwen/Qwen3-8B');
    assert.equal(harness.runtime.modelSource, 'fixed');
    await harness.runtime.refreshModelLabel();
    const catalog = harness.runtime.snapshot().modelCatalog;
    assert.equal(catalog.default.label, 'fake-provider / fake-model');
    assert.deepEqual(catalog.models.map((item) => `${item.provider}/${item.id}`), ['fake-provider/fake-model', 'sili/Qwen/Qwen3-8B']);
    assert.equal(harness.runtime.snapshot().runtime.modelIssue, null);

    harness.event({ text: '小深 在吗', messageId: 101 });
    await waitFor(() => gateway.sent.length === 1 && ![...harness.runtime.groupStates.values()].some(state => state.busy), { label: 'first pinned reply' });
    assert.deepEqual(harness.model.replyCalls()[0].selection, { provider: 'sili', model: 'Qwen/Qwen3-8B' });

    harness.event({ text: '路过的一条普通消息', userId: 20003, nickname: '小红', messageId: 102 });
    await waitFor(() => harness.model.summaryCalls().length >= 1 && harness.storage.peek('10001', '90001').summaryUpdatedAt !== null, { label: 'pinned summary' });
    assert.deepEqual(harness.model.summaryCalls()[0].selection, { provider: 'sili', model: 'Qwen/Qwen3-8B' });
    assert.equal(gateway.sent.length, 1);

    harness.runtime.applyConfig({ ...harness.runtime.config, modelProvider: 'deepseek-account', modelId: 'deepseek-flash' });
    await harness.runtime.refreshModelLabel();
    assert.equal(harness.runtime.modelLabel, 'deepseek-account / deepseek-flash');
    assert.equal(harness.runtime.modelSource, 'fixed');
    harness.event({ text: '小深 换个模型', messageId: 103 });
    await waitFor(() => gateway.sent.length === 2 && ![...harness.runtime.groupStates.values()].some(state => state.busy), { label: 'reply after live model switch' });
    assert.deepEqual(harness.model.replyCalls()[1].selection, { provider: 'deepseek-account', model: 'deepseek-flash' });

    harness.runtime.applyConfig({ ...harness.runtime.config, modelProvider: '', modelId: '' });
    await harness.runtime.refreshModelLabel();
    assert.equal(harness.runtime.modelLabel, 'fake-provider / fake-model');
    assert.equal(harness.runtime.modelSource, 'default');
    harness.event({ text: '小深 回到默认', messageId: 104 });
    await waitFor(() => gateway.sent.length === 3 && ![...harness.runtime.groupStates.values()].some(state => state.busy), { label: 'reply after returning to Harness default' });
    assert.equal(harness.model.replyCalls()[2].selection, undefined);
  } finally {
    await harness.cleanup();
  }
});

test('explicit streamed output character cap rejects oversized text and abandons stream', async () => {
  const {ctx,llm}=fakeContext();
  let closed=false;
  llm.prepareCall=async(config,signal,controls)=>({
    config:{...config,...controls({}, {})},async *stream(){
      try{
        yield {type:'text-delta',text:'a'.repeat(8000)};
        yield {type:'text-delta',text:'b'.repeat(3000)};
        yield {type:'finish',reason:{kind:'stop'}};
      }finally{closed=true;}
    },
  });
  const adapter=new DshModelAdapter(ctx);
  await assert.rejects(adapter.generate({system:'a',user:'b',maxOutputChars:10000,maxTokens:2400}),/字符上限/);
  assert.equal(closed,true);
});
