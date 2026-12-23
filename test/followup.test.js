import test from 'node:test';
import assert from 'node:assert/strict';
import { createGateway, createHarness, FakeModel, waitFor, delay } from './helpers.js';

test('direct mention opens a follow-up chat only for that caller; follow-ups skip the roll, cooldown and hourly cap and are sent as plain text', async () => {
  const gateway = await createGateway();
  const h = createHarness(gateway, { config: { probabilityPercent: 0, cooldownSeconds: 86400, hourlyLimit: 0, chatWindowSeconds: 120, chatMaxReplies: 4 } });
  try {
    await h.runtime.start();
    h.event({ messageId: 1001, text: '今天有点累' });
    await delay(50);
    assert.equal(gateway.sent.length, 0);
    assert.equal(h.model.replyCalls().length, 0);

    h.event({ messageId: 1002, at: true, text: ' 在吗' });
    await waitFor(() => gateway.sent.length === 1 && ![...h.runtime.groupStates.values()].some(state => state.busy));
    assert.match(h.model.replyCalls()[0].user, /直接点名你/);

    h.event({ messageId: 1003, text: '今天加班到好晚' });
    await waitFor(() => gateway.sent.length === 2 && ![...h.runtime.groupStates.values()].some(state => state.busy));
    const firstFollowUp = h.model.replyCalls()[1];
    assert.match(firstFollowUp.user, /正在和对方继续聊天/);
    assert.doesNotMatch(firstFollowUp.user, /直接点名你/);
    assert.match(firstFollowUp.system, /热心的群友小深/);

    // Another member is not part of the caller's chat and cannot win the zero-percent ordinary roll.
    h.event({ userId: '20003', nickname: '小红', messageId: 1004, text: '我也好累' });
    await delay(50);
    assert.equal(gateway.sent.length, 2);
    assert.equal(h.model.replyCalls().length, 2);

    // The caller talking to somebody else with a real @ is not continuing the chat with the bot.
    h.event({ messageId: 1005, segments: [{ type: 'at', data: { qq: '20003' } }, { type: 'text', data: { text: ' 你那边怎么样' } }] });
    await delay(50);
    assert.equal(gateway.sent.length, 2);
    assert.equal(h.model.replyCalls().length, 2);

    h.event({ messageId: 1006, text: '那你说我该怎么办' });
    await waitFor(() => gateway.sent.length === 3 && ![...h.runtime.groupStates.values()].some(state => state.busy));
    assert.equal(h.model.replyCalls().length, 3);
    assert.match(h.model.replyCalls()[2].user, /正在和对方继续聊天/);

    for (const sent of gateway.sent) {
      assert.equal(String(sent.group_id), '90001');
      assert.equal(sent.message.length, 1);
      assert.equal(sent.message[0].type, 'text');
      assert.equal(typeof sent.message[0].data.text, 'string');
    }
    const state = h.runtime.groupStates.get('90001');
    assert.equal(state.ordinarySentAt.length, 0);
    assert.equal(state.chatSession.senderId, '20002');
    assert.equal(state.chatSession.remaining, 2);
    const record = h.storage.peek('10001', '90001');
    assert.equal(record.raw.filter((item) => item.self).length, 3);
    assert.equal(record.raw.filter((item) => !item.self).length, 6);
    assert.ok(record.raw.some((item) => item.senderId === '20003' && item.text === '我也好累'));
  } finally { await h.cleanup(); }
});

test('every reply from the caller slides the window forward; silence past the window ends follow-ups until the bot is called again', async () => {
  const gateway = await createGateway();
  const h = createHarness(gateway, { config: { probabilityPercent: 0, chatWindowSeconds: 60, chatMaxReplies: 10 } });
  try {
    await h.runtime.start();
    h.event({ messageId: 1101, text: '小深，陪我聊聊' });
    await waitFor(() => gateway.sent.length === 1 && ![...h.runtime.groupStates.values()].some(state => state.busy));

    h.clock.advance(40_000);
    h.event({ messageId: 1102, text: '最近总睡不着' });
    await waitFor(() => gateway.sent.length === 2 && ![...h.runtime.groupStates.values()].some(state => state.busy));

    // Without sliding renewal the original window would have closed at t=60s.
    h.clock.advance(55_000);
    h.event({ messageId: 1103, text: '白天又很困' });
    await waitFor(() => gateway.sent.length === 3 && ![...h.runtime.groupStates.values()].some(state => state.busy));

    h.clock.advance(54_000);
    h.event({ messageId: 1104, text: '有什么办法吗' });
    await waitFor(() => gateway.sent.length === 4 && ![...h.runtime.groupStates.values()].some(state => state.busy));
    assert.equal(h.model.replyCalls().length, 4);

    h.clock.advance(61_000);
    h.event({ messageId: 1105, text: '算了，我自己想想' });
    await delay(60);
    assert.equal(gateway.sent.length, 4);
    assert.equal(h.model.replyCalls().length, 4);

    h.event({ messageId: 1106, text: '小深，你还在吗' });
    await waitFor(() => gateway.sent.length === 5 && ![...h.runtime.groupStates.values()].some(state => state.busy));
    assert.match(h.model.replyCalls()[4].user, /直接点名你/);
    h.event({ messageId: 1107, text: '那再听我说两句' });
    await waitFor(() => gateway.sent.length === 6 && ![...h.runtime.groupStates.values()].some(state => state.busy));
    assert.match(h.model.replyCalls()[5].user, /正在和对方继续聊天/);
  } finally { await h.cleanup(); }
});

test('each wake grants a bounded follow-up budget; only a new direct call resets it', async () => {
  const gateway = await createGateway();
  const h = createHarness(gateway, { config: { probabilityPercent: 0, chatWindowSeconds: 300, chatMaxReplies: 2 } });
  try {
    await h.runtime.start();
    h.event({ messageId: 1201, text: '小深，在吗' });
    await waitFor(() => gateway.sent.length === 1 && ![...h.runtime.groupStates.values()].some(state => state.busy));
    h.event({ messageId: 1202, text: '我想问个事' });
    await waitFor(() => gateway.sent.length === 2 && ![...h.runtime.groupStates.values()].some(state => state.busy));
    h.event({ messageId: 1203, text: '就是关于明天的安排' });
    await waitFor(() => gateway.sent.length === 3 && ![...h.runtime.groupStates.values()].some(state => state.busy));
    h.event({ messageId: 1204, text: '你怎么不说话' });
    await delay(60);
    assert.equal(gateway.sent.length, 3);
    assert.equal(h.model.replyCalls().length, 3);
    assert.deepEqual(h.model.replyCalls().map((call) => /正在和对方继续聊天/.test(call.user)), [false, true, true]);

    // The window is still open, but a fresh direct call resets the allowance.
    h.event({ messageId: 1205, text: '小深小深' });
    await waitFor(() => gateway.sent.length === 4 && ![...h.runtime.groupStates.values()].some(state => state.busy));
    assert.match(h.model.replyCalls()[3].user, /直接点名你/);
    h.event({ messageId: 1206, text: '第一句' });
    await waitFor(() => gateway.sent.length === 5 && ![...h.runtime.groupStates.values()].some(state => state.busy));
    h.event({ messageId: 1207, text: '第二句' });
    await waitFor(() => gateway.sent.length === 6 && ![...h.runtime.groupStates.values()].some(state => state.busy));
    h.event({ messageId: 1208, text: '第三句' });
    await delay(60);
    assert.equal(gateway.sent.length, 6);
    assert.equal(h.model.replyCalls().length, 6);
    assert.equal(h.runtime.groupStates.get('90001').ordinarySentAt.length, 0);
  } finally { await h.cleanup(); }
});

test('a failed follow-up is reported without retry and still consumes one allowance until the next direct call', async () => {
  const gateway = await createGateway();
  const model = new FakeModel((options, callNumber) => {
    if (callNumber === 2) throw new Error('模拟续聊模型失败');
    return '好的。';
  });
  const h = createHarness(gateway, { model, config: { probabilityPercent: 0, chatWindowSeconds: 300, chatMaxReplies: 1 } });
  try {
    await h.runtime.start();
    h.event({ messageId: 1251, text: '小深，在吗' });
    await waitFor(() => gateway.sent.length === 1 && ![...h.runtime.groupStates.values()].some(state => state.busy));
    h.event({ messageId: 1252, text: '我跟你说个事' });
    await waitFor(() => h.runtime.lastError?.kind === 'model');
    assert.match(h.runtime.lastError.message, /模拟续聊模型失败/);
    assert.equal(gateway.sent.length, 1);
    assert.equal(h.model.replyCalls().length, 2);
    h.runtime.dismissError();
    h.event({ messageId: 1253, text: '再试一次' });
    await delay(60);
    assert.equal(gateway.sent.length, 1);
    assert.equal(h.model.replyCalls().length, 2);
    assert.equal(h.runtime.lastError, null);

    h.event({ messageId: 1254, text: '小深，重新叫你一次' });
    await waitFor(() => gateway.sent.length === 2 && ![...h.runtime.groupStates.values()].some(state => state.busy));
    assert.match(h.model.replyCalls()[2].user, /直接点名你/);
    h.event({ messageId: 1255, text: '现在可以继续了' });
    await waitFor(() => gateway.sent.length === 3 && ![...h.runtime.groupStates.values()].some(state => state.busy));
    assert.equal(h.runtime.lastError, null);
  } finally { await h.cleanup(); }
});

test('busy groups coalesce follow-ups, let the latest direct caller take over, and keep the chat bound to that caller', async () => {
  const gateway = await createGateway();
  const pending = [];
  const model = new FakeModel(({ signal }) => new Promise((resolve, reject) => { pending.push({ resolve, reject, signal }); }));
  const h = createHarness(gateway, { model, config: { probabilityPercent: 0, chatWindowSeconds: 180, chatMaxReplies: 5 } });
  try {
    await h.runtime.start();
    const state = () => h.runtime.groupStates.get('90001');

    h.event({ messageId: 1301, text: '小深，帮我个忙' });
    await waitFor(() => pending.length === 1);
    h.event({ messageId: 1302, text: '第一句补充' });
    h.event({ messageId: 1303, text: '第二句补充' });
    await delay(30);
    assert.equal(h.model.replyCalls().length, 1);
    assert.equal(state().pendingFollowUp.id, '1303');
    assert.equal(gateway.sent.length, 0);

    pending[0].resolve('好的你说。');
    await waitFor(() => pending.length === 2);
    assert.equal(gateway.sent.length, 1);
    assert.match(model.replyCalls()[1].user, /正在和对方继续聊天/);
    assert.match(model.replyCalls()[1].user, /第一句补充/);
    assert.match(model.replyCalls()[1].user, /第二句补充/);
    pending[1].resolve('我听着呢。');
    await waitFor(() => gateway.sent.length === 2 && ![...h.runtime.groupStates.values()].some(state => state.busy));
    await delay(40);
    assert.equal(pending.length, 2);
    assert.equal(state().chatSession.remaining, 4);

    // Start another follow-up from A, then let B call the bot while A's reply is still being generated.
    h.event({ messageId: 1304, text: '再来一轮' });
    await waitFor(() => pending.length === 3);
    h.event({ userId: '20003', nickname: '小红', messageId: 1305, text: '小深，也帮我看一下' });
    h.event({ messageId: 1306, text: '我这边还有问题' });
    h.event({ userId: '20003', nickname: '小红', messageId: 1307, text: '就是这个报错' });
    await delay(30);
    assert.equal(state().pendingDirect.id, '1305');
    assert.equal(state().pendingFollowUp, null);
    assert.equal(state().chatSession.senderId, '20003');
    assert.equal(pending.length, 3);

    pending[2].resolve('收到。');
    await waitFor(() => pending.length === 4);
    assert.equal(gateway.sent.length, 3);
    const bDirect = model.replyCalls()[3];
    assert.match(bDirect.user, /直接点名你/);
    assert.match(bDirect.user, /就是这个报错/);

    // B keeps talking after B's direct reply started; A's plain messages no longer belong to the chat.
    h.event({ userId: '20003', nickname: '小红', messageId: 1308, text: '你看到了吗' });
    h.event({ messageId: 1309, text: '我这边还是不行' });
    await delay(30);
    assert.equal(state().pendingFollowUp.id, '1308');
    pending[3].resolve('我看到了。');
    await waitFor(() => pending.length === 5);
    assert.equal(gateway.sent.length, 4);
    const bFollowUp = model.replyCalls()[4].user;
    assert.match(bFollowUp, /正在和对方继续聊天/);
    assert.match(bFollowUp, /你看到了吗/);
    pending[4].resolve('别急，我帮你看看。');
    await waitFor(() => gateway.sent.length === 5 && ![...h.runtime.groupStates.values()].some(state => state.busy));

    h.event({ messageId: 1310, text: '我这边还是不行' });
    await delay(50);
    assert.equal(pending.length, 5);
    assert.equal(gateway.sent.length, 5);

    h.event({ userId: '20003', nickname: '小红', messageId: 1311, text: '好的谢谢' });
    await waitFor(() => pending.length === 6);
    assert.match(model.replyCalls()[5].user, /正在和对方继续聊天/);
    pending[5].resolve('不客气。');
    await waitFor(() => gateway.sent.length === 6 && ![...h.runtime.groupStates.values()].some(state => state.busy));
    assert.equal(h.model.replyCalls().length, 6);
  } finally { await h.cleanup(); }
});

test('stop/restart and editing follow-up settings end active chat; zero disables the feature while direct mentions still work', async () => {
  const gateway = await createGateway();
  const h = createHarness(gateway, { config: { probabilityPercent: 0, chatWindowSeconds: 300, chatMaxReplies: 5 } });
  try {
    await h.runtime.start();
    h.event({ messageId: 1401, text: '小深，在吗' });
    await waitFor(() => gateway.sent.length === 1 && ![...h.runtime.groupStates.values()].some(state => state.busy));
    h.event({ messageId: 1402, text: '陪我聊会' });
    await waitFor(() => gateway.sent.length === 2 && ![...h.runtime.groupStates.values()].some(state => state.busy));
    h.runtime.stop();
    const restarted = await h.runtime.start();
    assert.equal(restarted.ok, true, JSON.stringify(restarted.error));
    h.event({ messageId: 1403, text: '人呢' });
    await delay(60);
    assert.equal(gateway.sent.length, 2);
    assert.equal(h.model.replyCalls().length, 2);

    h.event({ messageId: 1404, text: '小深，再出来' });
    await waitFor(() => gateway.sent.length === 3 && ![...h.runtime.groupStates.values()].some(state => state.busy));
    h.event({ messageId: 1405, text: '刚说到哪了' });
    await waitFor(() => gateway.sent.length === 4 && ![...h.runtime.groupStates.values()].some(state => state.busy));

    h.runtime.applyConfig({ ...h.runtime.config, chatWindowSeconds: 0 });
    assert.equal(h.runtime.groupStates.get('90001').chatSession, null);
    h.event({ messageId: 1406, text: '继续继续说' });
    await delay(60);
    assert.equal(gateway.sent.length, 4);
    h.event({ messageId: 1407, text: '小深？' });
    await waitFor(() => gateway.sent.length === 5 && ![...h.runtime.groupStates.values()].some(state => state.busy));
    h.event({ messageId: 1408, text: '还是继续说' });
    await delay(60);
    assert.equal(gateway.sent.length, 5);

    h.runtime.applyConfig({ ...h.runtime.config, chatWindowSeconds: 300, chatMaxReplies: 1 });
    h.event({ messageId: 1409, text: '小深，重新开始' });
    await waitFor(() => gateway.sent.length === 6 && ![...h.runtime.groupStates.values()].some(state => state.busy));
    h.event({ messageId: 1410, text: '第一条续聊' });
    await waitFor(() => gateway.sent.length === 7 && ![...h.runtime.groupStates.values()].some(state => state.busy));
    h.event({ messageId: 1411, text: '第二条应该被拦下' });
    await delay(60);
    assert.equal(gateway.sent.length, 7);
    assert.equal(h.model.replyCalls().length, 7);
    assert.deepEqual(h.model.replyCalls().map((call) => /正在和对方继续聊天/.test(call.user)), [false, true, false, true, false, false, true]);
  } finally { await h.cleanup(); }
});
