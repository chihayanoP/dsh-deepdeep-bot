import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createGateway, createHarness, FakeModel, makeEvent, waitFor, delay, tempDir } from './helpers.js';
import { MemoryStorage } from '../lib/storage.js';
import { BotRuntime } from '../lib/core.js';

test('whitelist gate: inactive groups never reach model or outbound, active direct @ replies as one plain-text segment', async () => {
  const gateway = await createGateway();
  const h = createHarness(gateway, { token: '' });
  try {
    const result = await h.runtime.start();
    assert.equal(result.ok, true, JSON.stringify(result.error));
    assert.equal(h.runtime.status, 'running');
    assert.equal(gateway.actions.find((a) => a.action === 'get_login_info').params && true, true);
    // Inactive group message and private message: ignored before any model or outbound call.
    h.event({ groupId: '90002', messageId: 1, at: true, text: ' 不活跃群' });
    gateway.emitEvent({ post_type: 'message', message_type: 'private', self_id: 10001, user_id: 30003, message_id: 2, time: Math.floor(h.clock.now / 1000), message: [{ type: 'text', data: { text: '私聊' } }] });
    await delay(60);
    assert.equal(h.model.calls.length, 0);
    assert.equal(gateway.sent.length, 0);
    assert.equal(h.storage.snapshot('10001').length, 0);

    h.event({ groupId: '90001', messageId: 3, at: true, text: ' 今天好安静' });
    await waitFor(() => gateway.sent.length === 1 && ![...h.runtime.groupStates.values()].some(state => state.busy));
    assert.equal(h.model.replyCalls().length, 1);
    const sent = gateway.sent[0];
    assert.equal(String(sent.group_id), '90001');
    assert.deepEqual(sent.message, [{ type: 'text', data: { text: '我在呢，怎么啦？' } }]);
    const call = h.model.replyCalls()[0];
    assert.match(call.user, /真正的 @/);
    assert.match(call.user, /今天好安静/);
    assert.match(call.system, /热心的群友小深/);
    // Both inbound and the bot's own successfully sent reply are remembered.
    const record = h.runtime.storage.peek('10001', '90001');
    assert.equal(record.raw.length, 2);
    assert.equal(record.raw[0].self, false);
    assert.equal(record.raw[1].self, true);
    assert.equal(record.raw[1].text, '我在呢，怎么啦？');
  } finally { await h.cleanup(); }
});

test('wake names: configured primary and alias match text, case-insensitive, without relying on QQ nickname; own/bot messages ignored', async () => {
  const gateway = await createGateway();
  const h = createHarness(gateway, { config: { botNames: ['小深', 'DeepPal'], probabilityPercent: 0, chatWindowSeconds: 0 } });
  try {
    await h.runtime.start();
    h.event({ text: '小深，你觉得呢？', messageId: 11 });
    await waitFor(() => gateway.sent.length === 1 && ![...h.runtime.groupStates.values()].some(state => state.busy));
    assert.match(h.model.replyCalls()[0].user, /文字叫名字/);
    h.event({ text: 'deepPal 在吗', messageId: 12 });
    await waitFor(() => gateway.sent.length === 2 && ![...h.runtime.groupStates.values()].some(state => state.busy));
    assert.equal(h.model.replyCalls().length, 2);
    // Plain text containing QQ number is ordinary, not direct; probability is zero.
    h.event({ text: '10001 是什么号码', messageId: 13 });
    // Message from another account flagged as bot is ignored.
    const fromBot = makeEvent({ text: '@小深 机器人循环', messageId: 14, time: Math.floor(h.clock.now / 1000) });
    fromBot.sender.is_bot = true;
    gateway.emitEvent(fromBot);
    // Echo of our own message is ignored.
    gateway.emitEvent({ post_type: 'message_sent', message_type: 'group', self_id: 10001, group_id: 90001, user_id: 10001, message_id: 15, time: Math.floor(h.clock.now / 1000), message: [{ type: 'text', data: { text: '我自己' } }] });
    await delay(80);
    assert.equal(gateway.sent.length, 2);
    assert.equal(h.model.replyCalls().length, 2);
    // Only normal text segments from human messages are stored; they include the ordinary message, not echoes/bot messages.
    const originals = h.storage.peek('10001', '90001').raw.filter((m) => !m.self).map((m) => m.id);
    assert.ok(originals.includes('13'));
    assert.ok(!originals.includes('14'));
    assert.ok(!originals.includes('15'));
  } finally { await h.cleanup(); }
});

test('ordinary roll, cooldown, hourly cap count only ordinary replies, while direct mentions bypass both', async () => {
  const gateway = await createGateway();
  let roll = 0.99;
  const h = createHarness(gateway, { config: { probabilityPercent: 50, cooldownSeconds: 60, hourlyLimit: 2, chatWindowSeconds: 0 }, runtimeOptions: { random: () => roll } });
  try {
    await h.runtime.start();
    h.event({ text: '随便聊聊一', messageId: 21 });
    await delay(50);
    assert.equal(gateway.sent.length, 0);
    roll = 0.1;
    h.event({ text: '随便聊聊二', messageId: 22 });
    await waitFor(() => gateway.sent.length === 1 && !h.runtime.groupStates.get('90001')?.busy);
    assert.equal(h.model.replyCalls().length, 1);
    // Within cooldown: ordinary message is rejected even when random would trigger; no model call is consumed.
    roll = 0;
    h.event({ text: '冷却中', messageId: 23 });
    await delay(50);
    assert.equal(h.model.replyCalls().length, 1);
    // Direct mention bypasses cooldown and does not consume the ordinary hourly slot.
    h.event({ text: '小深，你在吗', messageId: 24 });
    await waitFor(() => gateway.sent.length === 2 && !h.runtime.groupStates.get('90001')?.busy);
    assert.equal(h.model.replyCalls().length, 2);
    h.clock.advance(61_000);
    // Cooldown has passed; only one ordinary reply was actually sent (the direct reply does not consume the ordinary allowance), so a second ordinary is allowed.
    h.event({ text: '冷却后的普通消息', messageId: 25 });
    await waitFor(() => gateway.sent.length === 3 && !h.runtime.groupStates.get('90001')?.busy);
    assert.equal(h.model.replyCalls().length, 3);
    h.clock.advance(61_000);
    // Both ordinary slots are now used up within the same hour; the ordinary message is rejected.
    h.event({ text: '普通消息超过上限', messageId: 26 });
    await delay(60);
    assert.equal(h.model.replyCalls().length, 3);
    // Direct mention still gets through while ordinary cap is exhausted.
    h.event({ messageId: 27, at: true, text: ' 再点名' });
    await waitFor(() => gateway.sent.length === 4 && !h.runtime.groupStates.get('90001')?.busy);
    assert.equal(h.model.replyCalls().length, 4);
  } finally { await h.cleanup(); }
});

test('busy direct mentions coalesce into at most one follow-up, keeping only the latest pending direct ping', async () => {
  const gateway = await createGateway();
  const pending = [];
  const model = new FakeModel(({ signal }) => new Promise((resolve, reject) => {
    pending.push({ resolve, reject, signal });
  }));
  const h = createHarness(gateway, { model });
  try {
    await h.runtime.start();
    h.event({ messageId: 31, at: true, text: ' 第一次点名' });
    await waitFor(() => pending.length === 1);
    h.event({ messageId: 32, text: '小深第二次' });
    h.event({ messageId: 33, text: '小深第三次' });
    await delay(30);
    assert.equal(model.replyCalls().length, 1);
    assert.equal(gateway.sent.length, 0);
    pending[0].resolve('先回第一句。');
    await waitFor(() => pending.length === 2);
    assert.equal(gateway.sent.length, 1);
    const secondPrompt = model.replyCalls()[1].user;
    const triggerTail = secondPrompt.slice(secondPrompt.lastIndexOf('【本次触发'));
    assert.match(triggerTail, /小深第三次|文字叫名字/);
    assert.doesNotMatch(triggerTail, /小深第二次/);
    pending[1].resolve('再回合并后的最新一句。');
    await waitFor(() => gateway.sent.length === 2 && ![...h.runtime.groupStates.values()].some(state => state.busy));
    await delay(60);
    assert.equal(model.replyCalls().length, 2);
    assert.equal(gateway.sent.length, 2);
  } finally { await h.cleanup(); }
});

test('stop or removing a group during generation prevents the in-flight reply from being sent; removal purges memory', async () => {
  const gateway = await createGateway();
  let release;
  const model = new FakeModel(() => new Promise((resolve) => { release = resolve; }));
  const h = createHarness(gateway, { model });
  try {
    await h.runtime.start();
    h.event({ messageId: 41, text: '小深，在吗' });
    await waitFor(() => typeof release === 'function' && h.model.replyCalls().length === 1);
    const stopped = h.runtime.stop();
    assert.equal(stopped.ok, true);
    release('不应该发送');
    await delay(60);
    assert.equal(gateway.sent.length, 0);
    assert.equal(h.runtime.status, 'stopped');
    // Restart and accept another direct mention, then remove the group while LLM is still working.
    release = undefined;
    const restarted = await h.runtime.start();
    assert.equal(restarted.ok, true);
    h.event({ messageId: 42, text: '小深，再来' });
    await waitFor(() => typeof release === 'function' && h.model.replyCalls().length === 2);
    h.runtime.applyConfig({ ...h.runtime.config, activeGroups: [] });
    assert.equal(h.storage.has('10001', '90001'), false);
    release('也不应该发送');
    await delay(70);
    assert.equal(gateway.sent.length, 0);
    assert.equal(h.runtime.config.activeGroups.length, 0);
  } finally { await h.cleanup(); }
});

test('invalid model output, model failure and outbound failure are reported and never automatically retried', async () => {
  const gateway = await createGateway();
  let mode = 'empty';
  const model = new FakeModel(() => {
    if (mode === 'empty') return '   ';
    if (mode === 'long') return '长'.repeat(301);
    if (mode === 'throw') throw new Error('模拟模型不可用');
    return '正常回复';
  });
  const h = createHarness(gateway, { model });
  try {
    await h.runtime.start();
    h.event({ messageId: 51, text: '小深一' });
    await waitFor(() => h.runtime.lastError?.kind === 'output');
    assert.equal(gateway.sent.length, 0);
    assert.equal(h.model.replyCalls().length, 1);
    h.runtime.dismissError();
    mode = 'long';
    h.event({ messageId: 52, text: '小深二' });
    await waitFor(() => h.runtime.lastError?.kind === 'output');
    assert.match(h.runtime.lastError.message, /过长/);
    assert.equal(gateway.sent.length, 0);
    mode = 'throw';
    h.event({ messageId: 53, text: '小深三' });
    await waitFor(() => h.runtime.lastError?.kind === 'model');
    assert.match(h.runtime.lastError.message, /模型不可用/);
    await delay(80);
    assert.equal(h.model.replyCalls().length, 3);
    // Next successful generation clears the previous generation error.
    mode = 'ok';
    h.event({ messageId: 54, text: '小深四' });
    await waitFor(() => gateway.sent.length === 1 && ![...h.runtime.groupStates.values()].some(state => state.busy));
    assert.equal(h.runtime.lastError, null);
    // Gateway rejects send: show error, do not retry.
    gateway.sendHandler = () => ({ status: 'failed', retcode: 1200, data: { message: '模拟风控拒绝' } });
    h.event({ messageId: 55, text: '小深五' });
    await waitFor(() => h.runtime.lastError?.kind === 'send');
    assert.match(h.runtime.lastError.message, /消息发送失败/);
    const sends = gateway.actions.filter((a) => a.action === 'send_group_msg').length;
    assert.equal(sends, 2);
    await delay(100);
    assert.equal(gateway.actions.filter((a) => a.action === 'send_group_msg').length, 2);
    // Failed send is not added as a bot message.
    const selfMessages = h.storage.peek('10001', '90001').raw.filter((m) => m.self);
    assert.equal(selfMessages.length, 1);
  } finally { await h.cleanup(); }
});

test('startup refuses QQ mismatch and bad credentials without running; unexpected disconnect auto-reconnects without replay', async () => {
  const gateway = await createGateway({ token: 'right-token' });
  const h = createHarness(gateway, { token: '' });
  try {
    const unauthorized = await h.runtime.start();
    assert.equal(unauthorized.ok, false);
    assert.equal(h.runtime.running, false);
    assert.equal(h.runtime.lastError.kind, 'gateway');
    assert.equal(h.runtime.status, 'error');
    h.runtime.dismissError();
    h.runtime.token = 'right-token';
    gateway.loginQQ = '99999';
    const mismatch = await h.runtime.start();
    assert.equal(mismatch.ok, false);
    assert.match(mismatch.error.message, /账号不一致|鉴权|断开/);
    assert.equal(h.runtime.running, false);
    gateway.loginQQ = '10001';
    const ok = await h.runtime.start();
    assert.equal(ok.ok, true, JSON.stringify(ok.error));
    const before = gateway.connections;
    gateway.terminateClients();
    await waitFor(() => h.runtime.lastError?.kind === 'gateway');
    await waitFor(() => h.runtime.connection === 'connected' && gateway.connections > before, { timeout: 2500, label: 'auto reconnect' });
    assert.equal(h.runtime.status, 'running');
    assert.equal(h.runtime.lastError, null);
    assert.equal(gateway.sent.length, 0);
  } finally { await h.cleanup(); }
});

test('live config update: removing group purges, connection changes reconnect to new target, persona uses latest value', async () => {
  const gatewayA = await createGateway();
  const gatewayB = await createGateway({ loginQQ: '10002', groups: [{ group_id: 80001, group_name: 'B群' }] });
  const h = createHarness(gatewayA, { config: { probabilityPercent: 0 } });
  try {
    await h.runtime.start();
    h.event({ messageId: 61, text: '小深旧人设' });
    await waitFor(() => gatewayA.sent.length === 1);
    assert.match(h.model.replyCalls()[0].system, /热心/);
    h.runtime.applyConfig({ ...h.runtime.config, persona: '新的人设：冷静简洁。' });
    h.event({ messageId: 62, text: '小深新人设' });
    await waitFor(() => gatewayA.sent.length === 2);
    assert.match(h.model.replyCalls()[1].system, /新的人设：冷静简洁/);
    // Change account, gateway and active group while running: old connection closed, new target connected, old memory isolated.
    h.runtime.applyConfig({ botQQ: '10002', gatewayUrl: gatewayB.url, activeGroups: ['80001'], botNames: ['小深'], persona: '新人设', probabilityPercent: 0, cooldownSeconds: 60, hourlyLimit: 6 }, { tokenChanged: false });
    await waitFor(() => h.runtime.connection === 'connected' && h.runtime.botIdentity?.userId === '10002');
    assert.equal(h.runtime.config.botQQ, '10002');
    assert.deepEqual(h.runtime.snapshot().memory.map((m) => m.groupId), []);
    // Old account memory still isolated and intact in storage, inaccessible from the new account snapshot.
    assert.equal(h.storage.peek('10001', '90001').raw.length > 0, true);
    gatewayB.emitEvent(makeEvent({ loginQQ: '10002', groupId: '80001', messageId: 63, time: Math.floor(h.clock.now / 1000), text: '小深在B群' }));
    await waitFor(() => gatewayB.sent.length === 1);
    assert.equal(gatewayA.sent.length, 2);
    const bRecord = h.storage.peek('10002', '80001');
    assert.ok(bRecord.raw.length >= 1);
    // Clearing current account only leaves the old account's memory untouched.
    h.runtime.clearAllMemory();
    assert.equal(h.storage.peek('10002', '80001'), undefined);
    assert.ok(h.storage.peek('10001', '90001'));
  } finally { h.runtime.dispose(); await gatewayA.stop(); await gatewayB.stop(); try { fs.rmSync(h.dir, { recursive: true, force: true }); } catch {} }
});
