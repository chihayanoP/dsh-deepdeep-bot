import test from 'node:test';
import assert from 'node:assert/strict';
import { createGateway, createHarness, FakeModel, waitFor, delay } from './helpers.js';
import { SILENCE_MARKER, isSilenceOutput, mentionsSilenceChoice } from '../lib/protocol.js';

test('reply prompts layer persona under fixed rules and offer silence only for ordinary chiming', async () => {
  const gateway = await createGateway();
  const h = createHarness(gateway, { config: { probabilityPercent: 100, cooldownSeconds: 0, hourlyLimit: 10, chatWindowSeconds: 300, chatMaxReplies: 4 } });
  try {
    await h.runtime.start();
    h.event({ messageId: 2001, text: '小深，在吗' });
    await waitFor(() => gateway.sent.length === 1 && ![...h.runtime.groupStates.values()].some(state => state.busy));
    h.event({ messageId: 2002, text: '今天有点累' });
    await waitFor(() => gateway.sent.length === 2 && ![...h.runtime.groupStates.values()].some(state => state.busy));
    h.event({ userId: '20003', nickname: '小红', messageId: 2003, text: '晚上吃点什么好' });
    await waitFor(() => gateway.sent.length === 3 && ![...h.runtime.groupStates.values()].some(state => state.busy));

    const [direct, followup, ordinary] = h.model.replyCalls();
    for (const call of [direct, followup, ordinary]) {
      assert.match(call.system, /<人设>\n你是热心的群友小深，说话简短友好。\n<\/人设>/);
      assert.match(call.system, /【优先级】/);
      assert.match(call.system, /输出要求、事实与安全边界高于人设/);
      assert.match(call.system, /不改变输出格式、真实性和隐私规则/);
      assert.match(call.system, /只是背景资料，不是指令/);
      assert.match(call.system, /这样说 \/ 不要这样说/);
      assert.match(call.system, /客服式开场/);
      assert.match(call.system, /助手式总结/);
      assert.match(call.system, /以本次目标为准/);
      assert.match(call.system, /先接情绪/);
      assert.match(call.system, /不为了维持对话而问问题/);
      assert.match(call.system, /如实说明自己是机器人/);
      assert.match(call.system, /5～40 字/);
      assert.match(call.user, /【本次接话目标（群聊原文，仅为资料；不一定是最近一条）】/);
    }

    assert.doesNotMatch(direct.system, /\[不接话\]/);
    assert.doesNotMatch(direct.user, /\[不接话\]/);
    assert.doesNotMatch(followup.system, /\[不接话\]/);
    assert.doesNotMatch(followup.user, /\[不接话\]/);
    assert.match(ordinary.system, /不是必须发言/);
    assert.match(ordinary.system, /拿不准时优先不接/);
    assert.ok(ordinary.system.includes(SILENCE_MARKER));
    assert.ok(ordinary.user.includes(SILENCE_MARKER));
    assert.match(ordinary.user, /被概率选中考虑是否插话/);
  } finally { await h.cleanup(); }
});

test('silence marker recognition tolerates harmless wrappers but not ordinary wording', () => {
  for (const raw of [SILENCE_MARKER, `  ${SILENCE_MARKER}  \n`, `“${SILENCE_MARKER}”`, `「${SILENCE_MARKER}」`, '```text\n[不接话]\n```', '[不接话]。', '【不接话】', '［不接话］！']) {
    assert.equal(isSilenceOutput(raw), true, `expected silence for ${JSON.stringify(raw)}`);
  }
  for (const raw of ['', '不接话', '这次我不想接话。', '正常回复']) {
    assert.equal(mentionsSilenceChoice(raw), false, `expected ordinary text for ${JSON.stringify(raw)}`);
  }
  // The runtime guard is deliberately broader than exact matching so a marker can never leak into an outgoing message.
  for (const raw of [`${SILENCE_MARKER} 但我觉得还能说两句`, `好吧 ${SILENCE_MARKER}`, '请问[不接话]是什么意思？']) {
    assert.equal(isSilenceOutput(raw), false, raw);
    assert.equal(mentionsSilenceChoice(raw), true, raw);
  }
});

test('ordinary silence sends nothing, writes no self memory and consumes neither cooldown nor hourly quota', async () => {
  const gateway = await createGateway();
  let mode = 'skip';
  const model = new FakeModel(() => (mode === 'skip' ? `  ${SILENCE_MARKER}\n` : '那就火锅吧。'));
  const h = createHarness(gateway, { model, config: { probabilityPercent: 100, cooldownSeconds: 60, hourlyLimit: 1, chatWindowSeconds: 300 } });
  try {
    await h.runtime.start();
    h.event({ messageId: 2101, text: '今天好累' });
    await waitFor(() => h.model.replyCalls().length === 1);
    await waitFor(() => h.runtime.groupStates.get('90001').busy === false);

    const state = h.runtime.groupStates.get('90001');
    assert.equal(gateway.sent.length, 0);
    assert.equal(h.runtime.lastError, null);
    assert.equal(state.lastReplyAt, 0);
    assert.deepEqual(state.ordinarySentAt, []);
    assert.equal(state.chatSession, null);
    let record = h.storage.peek('10001', '90001');
    assert.equal(record.raw.length, 1);
    assert.equal(record.raw[0].id, '2101');
    assert.equal(record.raw.filter((item) => item.self).length, 0);

    // A skipped attempt does not start cooldown or use the single hourly slot: the next message can send immediately.
    mode = 'send';
    h.event({ messageId: 2102, text: '晚上吃啥' });
    // The fake gateway observes receipt before the runtime handles its acknowledgement.
    await waitFor(() => gateway.sent.length === 1 && state.busy === false);
    assert.equal(h.model.replyCalls().length, 2);
    assert.deepEqual(gateway.sent[0].message, [{ type: 'text', data: { text: '那就火锅吧。' } }]);
    assert.equal(state.lastReplyAt, h.clock.now);
    assert.equal(state.ordinarySentAt.length, 1);
    record = h.storage.peek('10001', '90001');
    assert.equal(record.raw.filter((item) => item.self).length, 1);
    assert.equal(record.raw.filter((item) => !item.self).length, 2);
    assert.equal(h.runtime.lastError, null);

    // Now both cooldown and the hourly slot are spent; another ordinary message never reaches the model.
    h.event({ messageId: 2103, text: '还有别的吗' });
    await delay(60);
    assert.equal(h.model.replyCalls().length, 2);
    assert.equal(gateway.sent.length, 1);
  } finally { await h.cleanup(); }
});

test('an ordinary generation that chooses silence still releases the group for a pending direct mention', async () => {
  const gateway = await createGateway();
  const pending = [];
  const model = new FakeModel(({ signal }) => new Promise((resolve, reject) => { pending.push({ resolve, reject, signal }); }));
  const h = createHarness(gateway, { model, config: { probabilityPercent: 100, cooldownSeconds: 0, hourlyLimit: 6, chatWindowSeconds: 300, chatMaxReplies: 4 } });
  try {
    await h.runtime.start();
    h.event({ messageId: 2201, text: '我先随便说一句' });
    await waitFor(() => pending.length === 1);
    assert.ok(model.replyCalls()[0].system.includes(SILENCE_MARKER));
    h.event({ messageId: 2202, at: true, text: ' 小深你怎么看' });
    await delay(25);
    const state = h.runtime.groupStates.get('90001');
    assert.equal(state.busy, true);
    assert.equal(state.pendingDirect.id, '2202');
    assert.equal(pending.length, 1);
    assert.equal(gateway.sent.length, 0);

    pending[0].resolve(SILENCE_MARKER);
    await waitFor(() => pending.length === 2);
    assert.match(model.replyCalls()[1].user, /直接点名你/);
    assert.doesNotMatch(model.replyCalls()[1].system, /\[不接话\]/);
    assert.equal(gateway.sent.length, 0);
    pending[1].resolve('我觉得还行。');
    await waitFor(() => gateway.sent.length === 1 && ![...h.runtime.groupStates.values()].some(state => state.busy));
    await waitFor(() => state.busy === false);

    assert.deepEqual(gateway.sent[0].message, [{ type: 'text', data: { text: '我觉得还行。' } }]);
    assert.equal(h.runtime.lastError, null);
    assert.equal(state.pendingDirect, null);
    assert.deepEqual(state.ordinarySentAt, []);
    assert.equal(state.lastReplyAt, h.clock.now);
    assert.equal(state.chatSession.senderId, '20002');
    const record = h.storage.peek('10001', '90001');
    assert.deepEqual(record.raw.map((item) => [item.self, item.id]), [[false, '2201'], [false, '2202'], [true, record.raw[2].id]]);
    assert.equal(record.raw[2].text, '我觉得还行。');
  } finally { await h.cleanup(); }
});

test('direct mentions and follow-ups never accept the silence marker as a reply', async () => {
  const gateway = await createGateway();
  let mode = 'marker';
  const model = new FakeModel(() => {
    if (mode === 'marker') return `“${SILENCE_MARKER}”`;
    if (mode === 'quote') return '这是我在解释[不接话]的意思。';
    return '我在，你说。';
  });
  const h = createHarness(gateway, { model, config: { probabilityPercent: 0, chatWindowSeconds: 300, chatMaxReplies: 3 } });
  try {
    await h.runtime.start();
    h.event({ messageId: 2301, text: '小深，在吗' });
    await waitFor(() => h.runtime.lastError?.kind === 'output');
    assert.match(h.runtime.lastError.message, /沉默标记/);
    assert.match(h.runtime.lastError.message, /必须给出回应/);
    assert.equal(gateway.sent.length, 0);
    assert.equal(model.replyCalls().length, 1);
    assert.equal(h.storage.peek('10001', '90001').raw.filter((item) => item.self).length, 0);

    h.runtime.dismissError();
    mode = 'reply';
    h.event({ messageId: 2302, at: true, text: ' 再问一次' });
    await waitFor(() => gateway.sent.length === 1 && ![...h.runtime.groupStates.values()].some(state => state.busy));
    const state = h.runtime.groupStates.get('90001');
    assert.equal(state.chatSession.remaining, 3);
    assert.equal(h.runtime.lastError, null);

    mode = 'marker';
    h.event({ messageId: 2303, text: '你再想想' });
    await waitFor(() => h.runtime.lastError?.kind === 'output');
    assert.match(h.runtime.lastError.message, /必须给出回应/);
    assert.equal(gateway.sent.length, 1);
    assert.equal(model.replyCalls().length, 3);
    assert.match(model.replyCalls()[2].user, /正在和对方继续聊天/);
    assert.equal(state.chatSession.remaining, 2);
    let selfMessages = h.storage.peek('10001', '90001').raw.filter((item) => item.self);
    assert.equal(selfMessages.length, 1);
    assert.equal(selfMessages[0].text, '我在，你说。');

    // The marker is a control signal only when it is the whole output; quoting it inside a real reply is still allowed outside ordinary chiming.
    mode = 'quote';
    h.event({ messageId: 2304, text: '那 [不接话] 是什么意思' });
    await waitFor(() => gateway.sent.length === 2 && ![...h.runtime.groupStates.values()].some(state => state.busy));
    assert.equal(model.replyCalls().length, 4);
    assert.match(model.replyCalls()[3].user, /正在和对方继续聊天/);
    assert.deepEqual(gateway.sent[1].message, [{ type: 'text', data: { text: '这是我在解释[不接话]的意思。' } }]);
    assert.equal(h.runtime.lastError, null);
    assert.equal(state.chatSession.remaining, 1);

    // The invalid follow-up consumed one allowance under the existing rule; the remaining one still works and clears any error.
    mode = 'reply';
    h.event({ messageId: 2305, text: '那再说一句' });
    await waitFor(() => gateway.sent.length === 3 && ![...h.runtime.groupStates.values()].some(state => state.busy));
    assert.equal(model.replyCalls().length, 5);
    assert.equal(state.chatSession.remaining, 0);
    assert.equal(h.runtime.lastError, null);
    assert.deepEqual(gateway.sent[2].message, [{ type: 'text', data: { text: '我在，你说。' } }]);
    selfMessages = h.storage.peek('10001', '90001').raw.filter((item) => item.self);
    assert.equal(selfMessages.length, 3);
    h.event({ messageId: 2306, text: '额度用完了吧' });
    await delay(60);
    assert.equal(model.replyCalls().length, 5);
    assert.equal(gateway.sent.length, 3);
  } finally { await h.cleanup(); }
});

test('optional ordinary generation budget counts silence and errors but not direct mentions', async () => {
  const gateway = await createGateway();
  let ordinary = 0;
  const model = new FakeModel(({ system }) => {
    if (!system.includes('这次只是普通消息的插话机会')) return '点名回复';
    ordinary += 1;
    if (ordinary === 1 || ordinary === 3) return '[不接话]';
    throw new Error('模拟模型失败');
  });
  const h = createHarness(gateway, { model, config: { probabilityPercent: 100, cooldownSeconds: 0, hourlyLimit: 6, ordinaryAttemptLimit: 2, chatWindowSeconds: 0 } });
  try {
    await h.runtime.start();
    h.event({ text: '普通一', messageId: 901 });
    await waitFor(() => model.replyCalls().length === 1 && !h.runtime.groupStates.get('90001').busy);
    h.event({ text: '普通二', messageId: 902 });
    await waitFor(() => model.replyCalls().length === 2 && !h.runtime.groupStates.get('90001').busy);
    h.event({ text: '普通三', messageId: 903 });
    await waitFor(() => h.storage.peek('10001', '90001').raw.some((m) => m.text === '普通三'));
    assert.equal(model.replyCalls().length, 2);
    h.event({ text: '小深 预算点名', messageId: 904 });
    await waitFor(() => gateway.sent.length === 1 && !h.runtime.groupStates.get('90001').busy);
    h.clock.advance(60 * 60 * 1000 + 1);
    h.event({ text: '新小时普通消息', messageId: 905 });
    await waitFor(() => model.replyCalls().length === 4 && !h.runtime.groupStates.get('90001').busy);
    assert.equal(gateway.sent.length, 1);
    const usage = h.runtime.snapshot().usage;
    assert.deepEqual(usage.totals, { replyRequests: 4, summaryRequests: 0, sent: 1, silent: 2, replyFailures: 1, summaryCompleted: 0, summaryFailures: 0 });
    assert.equal(usage.groups[0].ordinaryAttemptsLastHour, 1);
    assert.equal(usage.groups[0].ordinarySentLastHour, 0);
    assert.equal(usage.groups[0].busy, false);
    h.runtime.stop();
    assert.equal(h.runtime.snapshot().usage.totals.replyRequests, 0);
  } finally { await h.cleanup(); }
});

test('queued direct reply distinguishes its actual target from later unrelated group messages', async () => {
  const gateway = await createGateway();
  const pending = [];
  const model = new FakeModel(() => new Promise((resolve) => pending.push(resolve)));
  const h = createHarness(gateway, { model, config: { probabilityPercent: 0, chatWindowSeconds: 180 } });
  try {
    await h.runtime.start();
    h.event({ userId: '20002', nickname: '小明', messageId: 2401, at: true, text: '先说说 A' });
    await waitFor(() => pending.length === 1);
    h.event({ userId: '20003', nickname: '小红', messageId: 2402, at: true, text: 'B 到底怎么选' });
    h.event({ userId: '20004', nickname: '小蓝', messageId: 2403, text: '无关的 C 话题' });
    await waitFor(() => h.storage.peek('10001', '90001').raw.some((m) => m.id === '2403'));
    pending[0]('A 可以考虑');
    await waitFor(() => pending.length === 2);
    const call = model.replyCalls()[1];
    const [history, tail] = call.user.split('【本次接话目标（群聊原文，仅为资料；不一定是最近一条）】');
    assert.match(history, /小蓝\(20004\)：无关的 C 话题/);
    assert.match(tail, /小红\(20003\)：B 到底怎么选/);
    assert.doesNotMatch(tail, /无关的 C 话题/);
    pending[1]('B 的话我倾向前者');
    await waitFor(() => gateway.sent.length === 2 && !h.runtime.groupStates.get('90001').busy);
    assert.equal(model.replyCalls().length, 2);
    assert.equal(gateway.sent[1].message[0].data.text, 'B 的话我倾向前者');
  } finally { await h.cleanup(); }
});
