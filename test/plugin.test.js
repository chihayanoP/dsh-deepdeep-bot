import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { apply, Config, name as pluginName } from '../index.js';
import { tempDir } from './helpers.js';

const initial = { botQQ: '123456789', gatewayUrl: 'ws://127.0.0.1:3001', activeGroups: ['90001'], botNames: ['小深'], persona: '旧人设', probabilityPercent: 5, cooldownSeconds: 60, hourlyLimit: 6, ordinaryAttemptLimit: 0, affectionEnabled: true, personalMemoryEnabled: true, moodEnabled: true, chatWindowSeconds: 180, chatMaxReplies: 10, modelProvider: '', modelId: '', personaProfileEnabled:false, personaValues:'', personaStyle:'', personaBehavior:'', personaExamples:'', visionEnabled:false, visionModelProvider:'', visionModelId:'' };

function harness({ values = initial, editorFail = false, credentialFail = false, llm, defaultModel, seedMemory } = {}) {
  const dir = tempDir();
  if (seedMemory) { const folder = path.join(dir,'qq-group-bot-data'); fs.mkdirSync(folder); fs.writeFileSync(path.join(folder,'memory.json'), JSON.stringify(seedMemory)); }
  const valuesNow = { ...values };
  const refs = {};
  for (const key of Object.keys(initial)) refs[key] = { get() { return valuesNow[key]; } };
  const records = new Map();
  const state = { dir, refs, values: valuesNow, records, routes: [], editorFail, credentialFail, edits: 0 };
  const credentials = {
    async readRecord(key) { return records.get(key); },
    async modifyRecord(key, mutate) { if (state.credentialFail) throw new Error('模拟凭据库不可写'); const next = await mutate(records.get(key)); if (next !== undefined) records.set(key, next); return next; },
    async deleteRecord(key) { if (state.credentialFail) throw new Error('模拟凭据库不可写'); records.delete(key); },
  };
  const editor = {
    async edit(entry, change) {
      if (state.editorFail) throw new Error('模拟配置写入被拒绝');
      const next = change({ ...valuesNow });
      for (const key of Object.keys(initial)) {
        if (refs[key] && next[key] !== undefined) valuesNow[key] = next[key];
      }
      state.edits += 1;
    },
  };
  const ctx = {
    fiber: { entry: { id: 'dsh-deepdeep-bot' } },
    get(name) {
      if (name === 'profileContext') return { dir };
      if (name === 'credentials') return credentials;
      if (name === 'configEditor') return editor;
      if (name === 'webServer') return webServer;
      if (name === 'llm') return llm;
      if (name === 'agentDefaultModel') return defaultModel;
      return undefined;
    },
    effect(fn) { const dispose = fn(); if (typeof dispose === 'function') state.dispose = dispose; },
    inject(names, callback) { callback({ webServer, get: ctx.get, effect(fn) { const dispose = fn(); state.routeDispose = dispose; } }); },
  };
  const webServer = { register(route) { state.routes.push(route); return () => { state.routes = state.routes.filter((item) => item !== route); }; } };
  apply(ctx, refs);
  state.ctx = ctx;
  state.close = () => { state.routeDispose?.(); state.dispose?.(); try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} };
  return state;
}

async function call(h, action, payload = {}) {
  assert.equal(h.routes.length, 1);
  const route = h.routes[0];
  assert.equal(route.path, '/__dsh_deepdeep_bot/rpc');
  assert.equal(route.auth, 'required');
  const req = Readable.from([Buffer.from(JSON.stringify({ action, payload }))]);
  req.method = 'POST';
  return await new Promise((resolve, reject) => {
    const res = {
      statusCode: 0, writableEnded: false, headers: {},
      setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
      end(body) { this.writableEnded = true; try { resolve({ status: this.statusCode, headers: this.headers, body: JSON.parse(body) }); } catch (error) { reject(error); } },
    };
    Promise.resolve(route.handler(req, res)).catch(reject);
  });
}

test('host bundle registers authenticated RPC and saves settings/token without leaking token', async () => {
  assert.equal(pluginName, 'dsh-deepdeep-bot');
  const h = harness();
  try {
    const off = await call(h, 'getState');
    assert.equal(off.body.ok, true);
    assert.equal(off.body.data.runtime.status, 'stopped');
    assert.equal(off.body.data.tokenConfigured, false);
    const saved = await call(h, 'save', { config: { ...initial, persona: '新人设内容', probabilityPercent: 12, ordinaryAttemptLimit: 15, chatWindowSeconds: 240, chatMaxReplies: 8 }, accessToken: 'super-secret-token' });
    assert.equal(saved.body.ok, true, JSON.stringify(saved.body));
    assert.equal(saved.body.data.tokenConfigured, true);
    assert.equal(saved.body.data.config.persona, '新人设内容');
    assert.equal(saved.body.data.config.probabilityPercent, 12);
    assert.equal(saved.body.data.config.ordinaryAttemptLimit, 15);
    assert.equal(h.values.ordinaryAttemptLimit, 15);
    assert.equal(off.body.data.usage.totals.replyRequests, 0);
    assert.equal(saved.body.data.config.chatWindowSeconds, 240);
    assert.equal(saved.body.data.config.chatMaxReplies, 8);
    assert.equal(saved.body.data.config.modelProvider, '');
    assert.equal(saved.body.data.config.modelId, '');
    assert.equal(h.values.persona, '新人设内容');
    assert.equal(h.values.chatWindowSeconds, 240);
    assert.equal(h.values.chatMaxReplies, 8);
    assert.equal(h.edits, 1);
    assert.deepEqual(h.records.get('qq-group-bot/onebot-token'), { kind: 'grant', payload: { version: 1, token: 'super-secret-token' } });
    for (const view of [saved.body, (await call(h, 'getState')).body]) assert.equal(JSON.stringify(view).includes('super-secret-token'), false);
    // Keeping the existing token when accessToken is omitted still authorizes a non-loopback gateway.
    const remote = await call(h, 'save', { config: { ...initial, persona: '新人设内容', probabilityPercent: 12, gatewayUrl: 'wss://bot.example.test/onebot' } });
    assert.equal(remote.body.ok, true, JSON.stringify(remote.body));
    assert.equal(remote.body.data.tokenConfigured, true);
    // Clearing token with non-loopback endpoint is rejected before changing configuration.
    const badClear = await call(h, 'save', { config: { ...initial, persona: '不应写入', gatewayUrl: 'wss://bot.example.test/onebot' }, clearToken: true });
    assert.equal(badClear.body.ok, false);
    assert.equal(badClear.body.error.field, 'accessToken');
    assert.equal(h.values.persona, '新人设内容');
    assert.ok(h.records.has('qq-group-bot/onebot-token'));
    // Clearing on loopback removes the record.
    const cleared = await call(h, 'save', { config: { ...initial, persona: '新人设内容', probabilityPercent: 12 }, clearToken: true });
    assert.equal(cleared.body.ok, true, JSON.stringify(cleared.body));
    assert.equal(cleared.body.data.tokenConfigured, false);
    assert.equal(h.records.has('qq-group-bot/onebot-token'), false);
  } finally { h.close(); }
});

test('host save failures are explicit, keep settings untouched, and roll back a newly written token if config commit fails', async () => {
  const h = harness();
  try {
    const first = await call(h, 'save', { config: { ...initial, persona: '第一版' }, accessToken: 'old-token' });
    assert.equal(first.body.ok, true);
    // Validation error.
    const invalid = await call(h, 'save', { config: { ...initial, persona: '   ' }, accessToken: 'should-not-write' });
    assert.equal(invalid.body.ok, false);
    assert.equal(invalid.body.error.code, 'VALIDATION');
    assert.equal(invalid.body.error.field, 'persona');
    assert.match(invalid.body.error.message, /人设/);
    assert.equal(h.values.persona, '第一版');
    assert.equal(h.records.get('qq-group-bot/onebot-token').payload.token, 'old-token');
    // Credential write failure happens before the config edit.
    h.credentialFail = true;
    const noCred = await call(h, 'save', { config: { ...initial, persona: '第二版' }, accessToken: 'new-token' });
    h.credentialFail = false;
    assert.equal(noCred.body.ok, false);
    assert.equal(noCred.body.error.code, 'CREDENTIAL_SAVE');
    assert.equal(h.values.persona, '第一版');
    assert.equal(h.records.get('qq-group-bot/onebot-token').payload.token, 'old-token');
    // Editor rejects after token was changed: report failure and restore the old credential, never claim saved.
    h.editorFail = true;
    const rejected = await call(h, 'save', { config: { ...initial, persona: '第二版' }, accessToken: 'new-token' });
    h.editorFail = false;
    assert.equal(rejected.body.ok, false);
    assert.equal(rejected.body.error.code, 'SAVE_FAILED');
    assert.match(rejected.body.error.message, /配置保存失败/);
    assert.equal(h.values.persona, '第一版');
    assert.equal(h.records.get('qq-group-bot/onebot-token').payload.token, 'old-token');
    const state = await call(h, 'getState');
    assert.equal(state.body.data.config.persona, '第一版');
    assert.equal(state.body.data.tokenConfigured, true);
  } finally { h.close(); }
});

test('host snapshot advertises Harness and custom-provider models and persists a fixed model choice', async () => {
  const modelsByProvider = {
    'deepseek-account': [{ provider: 'deepseek-account', id: 'deepseek-flash', name: 'DeepSeek Flash' }],
    sili: [{ provider: 'sili', id: 'Qwen/Qwen3-8B', name: 'Qwen/Qwen3-8B', description: '自定义硅基流动模型', badge: { text: { en: 'Custom', 'zh-cn': '自定义' }, tone: 'info' } }],
  };
  const llm = {
    async listProviders() { return [{ id: 'deepseek-account', name: 'DeepSeek' }, { id: 'sili', name: '硅基流动' }]; },
    async listModels(provider) { return modelsByProvider[provider] || []; },
    async resolveModelInfo(provider, model) { return { provider, id: model, name: model }; },
  };
  const defaultModel = { currentSelection() { return { provider: 'deepseek-account', model: 'deepseek-flash' }; } };
  const h = harness({ llm, defaultModel });
  try {
    const initialView = await call(h, 'getState');
    assert.equal(initialView.body.ok, true, JSON.stringify(initialView.body));
    const before = initialView.body.data;
    assert.equal(before.runtime.model, 'deepseek-account / deepseek-flash');
    assert.equal(before.runtime.modelSource, 'default');
    assert.equal(before.runtime.modelIssue, null);
    assert.equal(before.modelCatalog.default.label, 'deepseek-account / deepseek-flash');
    assert.deepEqual(before.modelCatalog.models.map((item) => `${item.provider}/${item.id}`), ['deepseek-account/deepseek-flash', 'sili/Qwen/Qwen3-8B']);
    assert.equal(before.modelCatalog.models[1].providerName, '硅基流动');
    assert.equal(before.modelCatalog.models[1].badge.text, '自定义');
    const saved = await call(h, 'save', { config: { ...initial, modelProvider: 'sili', modelId: 'Qwen/Qwen3-8B' } });
    assert.equal(saved.body.ok, true, JSON.stringify(saved.body));
    assert.equal(saved.body.data.config.modelProvider, 'sili');
    assert.equal(saved.body.data.config.modelId, 'Qwen/Qwen3-8B');
    assert.equal(h.values.modelProvider, 'sili');
    assert.equal(h.values.modelId, 'Qwen/Qwen3-8B');
    assert.equal(saved.body.data.runtime.model, 'sili / Qwen/Qwen3-8B');
    assert.equal(saved.body.data.runtime.modelSource, 'fixed');
    const invalid = await call(h, 'save', { config: { ...initial, modelProvider: 'sili', modelId: '' } });
    assert.equal(invalid.body.ok, false);
    assert.equal(invalid.body.error.field, 'modelId');
    assert.equal(h.values.modelProvider, 'sili');
    assert.equal(h.values.modelId, 'Qwen/Qwen3-8B');
    const back = await call(h, 'save', { config: { ...initial, modelProvider: '', modelId: '' } });
    assert.equal(back.body.ok, true, JSON.stringify(back.body));
    assert.equal(back.body.data.runtime.modelSource, 'default');
    assert.equal(back.body.data.runtime.model, 'deepseek-account / deepseek-flash');
    assert.equal(h.values.modelProvider, '');
    assert.equal(h.values.modelId, '');
  } finally { h.close(); }
});

test('removing active groups requires explicit confirmation; start without model reports runtime error without throwing RPC', async () => {
  const h = harness({ values: { ...initial, activeGroups: ['90001', '90002'] } });
  try {
    const pending = await call(h, 'save', { config: { ...initial, activeGroups: ['90001'] } });
    assert.equal(pending.body.ok, false);
    assert.equal(pending.body.error.code, 'CONFIRM_PURGE');
    assert.deepEqual(pending.body.error.groups, ['90002']);
    assert.deepEqual(h.values.activeGroups, ['90001', '90002']);
    const confirmed = await call(h, 'save', { config: { ...initial, activeGroups: ['90001'] }, confirmPurge: true });
    assert.equal(confirmed.body.ok, true, JSON.stringify(confirmed.body));
    assert.deepEqual(h.values.activeGroups, ['90001']);
    const started = await call(h, 'start');
    assert.equal(started.status, 200);
    assert.equal(started.body.ok, true);
    assert.equal(started.body.data.ok, false);
    assert.equal(started.body.data.state.runtime.status, 'error');
    assert.equal(started.body.data.error.kind, 'model');
    assert.match(started.body.data.error.message, /模型/);
    const dismissed = await call(h, 'dismissError');
    assert.equal(dismissed.body.data.runtime.status, 'stopped');
    const stopped = await call(h, 'stop');
    assert.equal(stopped.body.ok, true);
    assert.equal(stopped.body.data.ok, true);
    assert.equal(stopped.body.data.state.runtime.status, 'stopped');
    const unknown = await call(h, 'nonsense');
    assert.equal(unknown.body.ok, false);
    assert.equal(unknown.body.error.code, 'UNKNOWN_ACTION');
    assert.ok(['function', 'object'].includes(typeof Config));
  } finally { h.close(); }
});

test('authenticated affection RPC lists only selected account/group, validates stale edits and persists switch', async () => {
  const h = harness({ seedMemory: { version: 1, accounts: { '123456789': { '90001': { summary: '不作为成员来源', raw: [{ id:'x', at:100, senderId:'20002', senderName:'群友', text:'旧消息', self:false }] } }, '99999': { '90001': { summary:'', raw:[{id:'y',at:100,senderId:'20003',senderName:'其他账号成员',text:'旧消息',self:false}] } } } } });
  try {
    const scope = { account:'123456789', groupId:'90001' };
    const old = await call(h,'affectionDetail',scope);
    assert.equal(old.body.ok,true);
    assert.equal(old.body.data.total,1);
    const member=old.body.data.members[0];
    assert.equal(member.id,'20002');
    assert.equal(member.score,50);
    const body={...scope,memberId:member.id,memberKey:member.key,score:88,version:member.version,expectedScore:member.score,expectedChangeAt:member.changeAt};
    const updated=await call(h,'setAffection',body);
    assert.equal(updated.body.ok,true);
    assert.equal(updated.body.data.score,88);
    assert.equal((await call(h,'setAffection',body)).body.error.code,'VALIDATION');
    assert.equal((await call(h,'affectionDetail',{...scope,account:'99999'})).body.error.code,'VALIDATION');
    assert.equal((await call(h,'affectionDetail',{...scope,groupId:'90002'})).body.error.code,'VALIDATION');
    const saved=await call(h,'save',{config:{...initial,affectionEnabled:false}});
    assert.equal(saved.body.ok,true);
    assert.equal(saved.body.data.config.affectionEnabled,false);
    assert.equal(h.values.affectionEnabled,false);
    assert.equal((await call(h,'affectionDetail',scope)).body.data.members[0].score,88);
    const disk=JSON.parse(fs.readFileSync(path.join(h.dir,'qq-group-bot-data','memory.json'),'utf8'));
    assert.equal(disk.accounts['123456789']['90001'].members['20002'].score,88);
    assert.equal(disk.accounts['99999']['90001'].raw[0].senderId,'20003');
  } finally { h.close(); }
});


test('authenticated personal memory RPC and mood configuration are scoped, persisted and independent', async () => {
  const h = harness({ seedMemory: { version:1, accounts:{'123456789':{'90001':{summary:'旧摘要里的爱好不自动恢复',raw:[{id:'x',at:100,senderId:'20002',senderName:'群友',text:'我喜欢原神',self:false}]}}}}});
  try {
    const scope = { account:'123456789', groupId:'90001' };
    const listed = await call(h,'personalMemoryDetail',scope);
    assert.equal(listed.body.ok,true);
    const member=listed.body.data.members[0];
    assert.equal(member.id,'20002');
    assert.equal(member.entries.length,0);
    const body={...scope,memberId:member.id,memberKey:member.key,version:member.version,kind:'interest',value:'绘画'};
    const updated=await call(h,'setPersonalMemory',body);
    assert.equal(updated.body.ok,true);assert.equal(updated.body.data.entries[0].value,'绘画');
    assert.equal((await call(h,'setPersonalMemory',body)).body.error.code,'VALIDATION');
    assert.equal((await call(h,'personalMemoryDetail',{...scope,account:'99999'})).body.error.code,'VALIDATION');
    const changed=await call(h,'save',{config:{...initial,personalMemoryEnabled:false,moodEnabled:false}});
    assert.equal(changed.body.ok,true);
    assert.equal(h.values.personalMemoryEnabled,false);
    assert.equal(h.values.moodEnabled,false);
    assert.equal(changed.body.data.relationships.personalMemoryEnabled,false);
    assert.equal(changed.body.data.relationships.moodEnabled,false);
    assert.equal(changed.body.data.affection.enabled,true);
    assert.equal((await call(h,'personalMemoryDetail',scope)).body.data.members[0].entries[0].value,'绘画');
    const cleared=await call(h,'clearPersonalMemory',{...body,version:updated.body.data.version});
    assert.equal(cleared.body.ok,true);assert.equal(cleared.body.data.entries.length,0);
    const disk=JSON.parse(fs.readFileSync(path.join(h.dir,'qq-group-bot-data','memory.json'),'utf8'));
    assert.equal(disk.accounts['123456789']['90001'].profiles['20002'].entries.length,0);
    assert.equal(disk.accounts['123456789']['90001'].raw[0].text,'我喜欢原神');
  } finally {h.close();}
});

test('authenticated config saves visual provider separately and rejects incomplete activation', async () => {
  const h=harness();
  try {
    const before=await call(h,'getState');
    assert.equal(before.body.data.vision.enabled,false);
    const bad=await call(h,'save',{config:{...initial,visionEnabled:true}});
    assert.equal(bad.body.ok,false);assert.equal(bad.body.error.field,'visionModelId');
    const next=await call(h,'save',{config:{...initial,visionEnabled:true,visionModelProvider:'vision-provider',visionModelId:'vision-model',personalMemoryEnabled:false,moodEnabled:false}});
    assert.equal(next.body.ok,true,JSON.stringify(next.body));
    assert.equal(next.body.data.vision.enabled,true);
    assert.equal(next.body.data.vision.configured,true);
    assert.equal(h.values.visionModelProvider,'vision-provider');
    assert.equal(h.values.visionModelId,'vision-model');
    assert.equal(h.values.modelProvider,'');
    assert.equal(h.values.personalMemoryEnabled,false);
    assert.equal(h.values.moodEnabled,false);
    const legacy={...initial};delete legacy.visionEnabled;delete legacy.visionModelProvider;delete legacy.visionModelId;delete legacy.personalMemoryEnabled;delete legacy.moodEnabled;
    const legacySave=await call(h,'save',{config:legacy});
    assert.equal(legacySave.body.ok,true);assert.equal(legacySave.body.data.vision.enabled,true);
    assert.equal(legacySave.body.data.config.personalMemoryEnabled,false);
  } finally {h.close();}
});

test('authenticated persona distillation and trial generate drafts without persisting samples, group history, or enablement', async () => {
  const profile = {personaValues:'重视真诚',personaStyle:'简短活泼',personaBehavior:'被调侃时轻松回应',personaExamples:'虚构：今天玩得很开心呀'};
  const calls=[];
  const llm={
    async listProviders(){return [{id:'fake'}];},
    async listModels(){return [{id:'text'}];},
    async resolveModelInfo(){return {id:'text'};},
    async prepareCall(config, signal, configure){
      const controls=configure({}, {});
      return {config:{...config,...controls},async *stream(options){
        calls.push(options);
        yield {type:'text-delta',text: options.system.includes('角色风格分析器') ? JSON.stringify(profile) : '试聊回复呀'};
        yield {type:'finish',reason:{kind:'stop'}};
      }};
    },
  };
  const h=harness({values:{...initial,modelProvider:'fake',modelId:'text'},llm,seedMemory:{version:1,accounts:{'123456789':{'90001':{summary:'绝不发送给人格整理的旧历史',raw:[]}}}}});
  try {
    const baselineDisk=fs.readFileSync(path.join(h.dir,'qq-group-bot-data','memory.json'),'utf8');
    const payload={persona:'虚构海洋角色',samples:'授权角色素材，独立测试样本'};
    assert.equal((await call(h,'distillPersona',payload)).body.error.field,'consent');
    assert.equal(calls.length,0);
    const distilled=await call(h,'distillPersona',{...payload,consent:true});
    assert.deepEqual(distilled.body,{ok:true,data:profile});
    assert.equal(calls.length,1);
    assert.equal(calls[0].provider,'fake');
    assert.equal(calls[0].model,'text');
    assert.match(calls[0].messages[0].content[0].text,/授权角色素材/);
    assert.doesNotMatch(JSON.stringify(calls),/绝不发送给人格整理的旧历史/);
    assert.equal(h.edits,0);
    assert.equal(h.values.persona,'旧人设');
    assert.equal(h.values.personaProfileEnabled,false);
    assert.equal(h.values.personaStyle,'');
    const trial=await call(h,'trialPersona',{persona:payload.persona,...profile,message:'虚构试聊消息',consent:true});
    assert.deepEqual(trial.body,{ok:true,data:{reply:'试聊回复呀'}});
    assert.equal(calls.length,2);
    assert.match(calls[1].system,/简短活泼/);
    assert.doesNotMatch(JSON.stringify(calls[1]),/授权角色素材|绝不发送给人格整理的旧历史/);
    assert.equal(h.edits,0);
    assert.equal(fs.readFileSync(path.join(h.dir,'qq-group-bot-data','memory.json'),'utf8'),baselineDisk);
    const saved=await call(h,'save',{config:{...initial,modelProvider:'fake',modelId:'text',...profile,personaProfileEnabled:true}});
    assert.equal(saved.body.ok,true,JSON.stringify(saved.body));
    assert.equal(h.values.persona,'旧人设');
    assert.equal(h.values.personaProfileEnabled,true);
    const read=await call(h,'getState');
    for(const key of Object.keys(profile)) assert.equal(read.body.data.config[key],profile[key]);
    assert.equal(JSON.stringify(h.values).includes(payload.samples),false);
    const rollback=await call(h,'save',{config:{...h.values,personaProfileEnabled:false}});
    assert.equal(rollback.body.ok,true);
    assert.equal(rollback.body.data.config.personaStyle,profile.personaStyle);
    assert.equal(rollback.body.data.config.persona,'旧人设');
  } finally {h.close();}
});
