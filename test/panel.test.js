import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8');

// Render the plugin's registered panel with a minimal React element/hook harness.
// This checks state-driven UI structure and filter wiring, not host CSS or layout.
function panelHarness() {
  const config = { botQQ: '10001', gatewayUrl: 'ws://127.0.0.1:3001', activeGroups: ['90001'], botNames: ['小深'], persona: '测试', probabilityPercent: 0, cooldownSeconds: 60, hourlyLimit: 6, ordinaryAttemptLimit: 20, chatWindowSeconds: 180, chatMaxReplies: 10, modelProvider: '', modelId: '' };
  const state = { config, tokenConfigured: false, runtime: { status: 'running', running: true, connection: 'connected', model: '模拟模型', modelSource: 'fixed', lastError: null }, modelCatalog: { models: [], errors: [] },
    groups: [{ groupId: '90001', groupName: '开发群', memberCount: 10 }, { groupId: '90002', groupName: '游戏群', memberCount: 20 }],
    affection: { enabled:true, memberLimit:5000, groups:[{groupId:'90001',groupName:'开发群',count:1,ignoredThisRun:2}] },
    memoryPolicy: { target: 200, batchSize: 20 }, memory: [{ groupId: '90001', active: true, rawCount: 211, summaryChars: 0, summaryUpdatedAt: null }],
    usage: { totals: { replyRequests: 3, summaryRequests: 2, sent: 1, silent: 1, replyFailures: 1, summaryCompleted: 2, summaryFailures: 0 }, groups: [{ groupId: '90001', groupName: '开发群', replyRequests: 3, summaryRequests: 2, sent: 1, silent: 1, ordinaryAttemptsLastHour: 2, ordinarySentLastHour: 1 }] } };
  let panel, cursor = 0;
  const panelValues = [state, { ...config, affectionEnabled:true, activeGroups: [...config.activeGroups], botNames: [...config.botNames] }];
  let values = panelValues;
  const calls=[];
  const member={id:'20002',key:'a'.repeat(24),name:'模拟群友',score:81,level:'友好',seenAt:100,changeAt:null,reason:'初始',version:0};
  const componentValues=['90001','','',0,{account:'10001',groupId:'90001',query:'',page:0,pageSize:30,total:1,members:[member]}];

  const React = {
    Fragment: 'fragment',
    createElement(type, props, ...children) { return { type, props: props ?? {}, children }; },
    useState(initial) {
      const index = cursor++;
      if (!(index in values)) values[index] = initial;
      return [values[index], (value) => { values[index] = typeof value === 'function' ? value(values[index]) : value; }];
    },
    useEffect() {},
    useRef(value) { return { current: value }; },
    useCallback(fn) { return fn; },
  };
  vm.runInNewContext(source, { URL, fetch: async (_,options) => { const body=JSON.parse(options.body); calls.push(body);return {json:async()=>({ok:true,data:{id:'20002',score:90}})}; }, window: { __ModuleLoader__: { load(spec) {
    const module = spec.factory((name) => { assert.equal(name, 'react'); return React; });
    module.apply({ slots: { inject(_, fn) { fn(); }, register(slot, fn) { if (slot.name === 'main') panel = fn; } } });
  } } } });
  assert.equal(typeof panel, 'function');
  return { calls, render() { values=panelValues; cursor = 0; return panel(); }, renderAffection(element) { values=componentValues; cursor=0; return element.type({...element.props,notify:()=>{}}); } };
}
function all(node) {
  if (Array.isArray(node)) return node.flatMap(all);
  if (node === null || typeof node !== 'object') return [];
  return [node, ...all(node.children)];
}
function content(node) {
  if (Array.isArray(node)) return node.map(content).join(' ');
  if (node == null || node === false) return '';
  if (typeof node !== 'object') return String(node);
  if (node.type === 'style') return '';
  return content(node.children);
}

test('panel renders local usage counters, memory batch threshold and group filtering', () => {
  const p = panelHarness();
  let tree = p.render();
  const text = content(tree);
  assert.match(text, /运行用量/);
  assert.match(text, /不是服务商实际计费次数或 Token/);
  assert.match(text, /再累积 9 条触发批量整理/);
  assert.match(text, /普通生成 2\/20/);
  assert.match(text, /开发群/);
  assert.match(text, /游戏群/);
  const search = all(tree).find((node) => node.props?.['aria-label'] === '搜索群名或群号');
  assert.ok(search);
  search.props.onChange({ target: { value: '游戏' } });
  tree = p.render();
  assert.match(content(tree), /1 \/ 2 群/);
  const groups = all(tree).find((node) => node.props?.['aria-label'] === '机器人已加入的群');
  assert.match(content(groups), /游戏群/);
  assert.doesNotMatch(content(groups), /开发群/);
});

test('affection panel shows group score, toggle, search, ignored counter and sends explicit scoped edit', async () => {
  const p=panelHarness();
  const node=all(p.render()).find(n=>n.type?.name==='AffectionPanel');
  assert.ok(node);
  let tree=p.renderAffection(node);
  assert.match(content(tree),/模拟群友/);assert.match(content(tree),/友好/);assert.match(content(tree),/跳过点名\/续聊 2 次/);
  const meter=all(tree).find(n=>n.props?.role==='meter');
  assert.equal(meter.props['aria-valuenow'],81);
  const toggle=all(tree).find(n=>n.props?.id==='qqbot-affection-enabled');
  assert.equal(toggle.props.checked,true);
  const edit=all(tree).find(n=>n.type==='button'&&content(n)==='调整');
  edit.props.onClick();
  tree=p.renderAffection(node);
  const input=all(tree).find(n=>n.props?.['aria-label']==='调整 模拟群友 的好感度');
  assert.equal(input.props.value,'81');
  input.props.onChange({target:{value:'90'}});
  tree=p.renderAffection(node);
  all(tree).find(n=>n.type==='button'&&content(n)==='保存').props.onClick();
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(p.calls[0],{action:'setAffection',payload:{account:'10001',groupId:'90001',memberId:'20002',memberKey:'a'.repeat(24),score:90,version:0,expectedScore:81,expectedChangeAt:null}});
});
