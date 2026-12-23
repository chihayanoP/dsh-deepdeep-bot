import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createGateway, createHarness, FakeModel, waitFor, delay } from './helpers.js';
import { MemoryStorage } from '../lib/storage.js';

test('rolling memory: raw window obeys max count, older messages are summarized with previous summary, expiry compacts, restart reloads summary', async () => {
  const gateway = await createGateway();
  const model = new FakeModel(({ system, user }) => {
    if (!system.includes('长期记忆整理器')) return '正常回复';
    const count = user.includes('旧摘要') && !user.includes('【旧摘要】\n（无）') ? '合并版' : '初始版';
    return `${count}：大家约好周五一起打游戏。`;
  });
  const h = createHarness(gateway, { model, config: { probabilityPercent: 0 }, runtimeOptions: { rawMaxMessages: 3, summaryBatchMessages: 1, rawRetentionMs: 10_000, summaryRetryMs: 500 } });
  try {
    await h.runtime.start();
    for (let i = 1; i <= 3; i += 1) h.event({ text: `普通消息${i}`, messageId: 100 + i });
    await delay(40);
    assert.equal(h.model.summaryCalls().length, 0);
    assert.equal(h.storage.peek('10001', '90001').raw.length, 3);
    h.event({ text: '需要整理的普通消息4', messageId: 104 });
    await waitFor(() => h.storage.peek('10001', '90001').raw.length === 3 && h.storage.peek('10001', '90001').summaryUpdatedAt !== null);
    const record = h.storage.peek('10001', '90001');
    assert.match(record.summary, /初始版/);
    assert.equal(record.raw.length, 3);
    assert.ok(!record.raw.some((m) => m.text === '普通消息1'));
    assert.equal(h.model.summaryCalls().length, 1);
    assert.match(h.model.summaryCalls()[0].user, /普通消息1/);
    assert.match(h.model.summaryCalls()[0].system, /敏感信息/);
    // The next compaction sends the previous summary and merges it.
    h.event({ text: '需要整理的普通消息5', messageId: 105 });
    await waitFor(() => h.model.summaryCalls().length === 2 && h.storage.peek('10001', '90001').summary.includes('合并版'));
    assert.match(h.model.summaryCalls()[1].user, /初始版/);
    assert.match(h.model.summaryCalls()[1].user, /普通消息2/);
    // Time-based expiry also compacts raw messages even without a new chat message.
    const before = h.storage.peek('10001', '90001').raw.length;
    assert.equal(before, 3);
    h.clock.advance(10_001);
    h.runtime.tickMemory();
    await waitFor(() => h.storage.peek('10001', '90001').raw.length === 0 && h.model.summaryCalls().length === 3);
    assert.match(h.model.summaryCalls()[2].user, /普通消息3/);
    // A fresh storage instance reloads both summary and raw from disk.
    h.storage.append('10001', '90001', { id: 'raw-extra', at: h.clock.now, senderId: '20002', senderName: '小明', text: '重启前原文', self: false });
    h.runtime.stop();
    const reloaded = new MemoryStorage(h.dir);
    const after = reloaded.peek('10001', '90001');
    assert.equal(after.raw.length, 1);
    assert.equal(after.raw[0].text, '重启前原文');
    assert.match(after.summary, /合并版/);
    assert.ok(after.summaryUpdatedAt > 0);
  } finally { await h.cleanup(); }
});

test('summary failure keeps pending raw beyond soft limit, reports warning/error, allows replies, later tick retries and recovers', async () => {
  const gateway = await createGateway();
  let failSummary = true;
  const model = new FakeModel(({ system }) => {
    if (!system.includes('长期记忆整理器')) return '摘要失败时仍然可以正常回复。';
    if (failSummary) throw new Error('模拟摘要模型失败');
    return '恢复后的长期摘要。';
  });
  const h = createHarness(gateway, { model, runtimeOptions: { rawMaxMessages: 2, summaryBatchMessages: 1, rawRetentionMs: 60_000, summaryRetryMs: 5000 } });
  try {
    await h.runtime.start();
    h.event({ text: '原文一', messageId: 201 });
    h.event({ text: '原文二', messageId: 202 });
    h.event({ text: '原文三触发整理', messageId: 203 });
    await waitFor(() => h.runtime.snapshot().memory[0]?.warning !== null && h.runtime.snapshot().memory[0]?.warning !== undefined);
    assert.equal(h.runtime.lastError.kind, 'memory');
    assert.match(h.runtime.lastError.message, /长期记忆整理失败/);
    assert.equal(h.storage.peek('10001', '90001').raw.length, 3);
    const memory = h.runtime.snapshot().memory[0];
    assert.equal(memory.rawCount, 3);
    assert.match(memory.warning.message, /模拟摘要模型失败/);
    // Normal reply still works while memory compaction is failing.
    h.event({ text: '小深，还在吗', messageId: 204 });
    await waitFor(() => gateway.sent.length === 1 && ![...h.runtime.groupStates.values()].some(state => state.busy));
    assert.equal(h.runtime.lastError.kind, 'memory');
    // Tight loop is avoided: immediate tick before retry time does not call the model again.
    const attempts = h.model.summaryCalls().length;
    h.runtime.tickMemory();
    await delay(40);
    assert.equal(h.model.summaryCalls().length, attempts);
    failSummary = false;
    h.clock.advance(5001);
    h.runtime.tickMemory();
    await waitFor(() => h.storage.peek('10001', '90001').summary === '恢复后的长期摘要。');
    assert.equal(h.storage.peek('10001', '90001').summaryUpdatedAt, h.clock.now);
    // Raw now within soft max 2; unsummarized content was never dropped on failure.
    assert.equal(h.storage.peek('10001', '90001').raw.length, 2);
    await waitFor(() => h.runtime.lastError === null && h.runtime.snapshot().memory[0].warning === null);
  } finally { await h.cleanup(); }
});

test('clearing memory aborts in-flight generation, removes only intended records, and account data stays isolated', async () => {
  const gateway = await createGateway();
  let release;
  const model = new FakeModel(({ system, user }) => {
    if (system.includes('长期记忆整理器')) return '摘要';
    if (String(user).includes('生成慢回复')) return new Promise((resolve) => { release = resolve; });
    return '回复';
  });
  const h = createHarness(gateway, { model, runtimeOptions: { rawMaxMessages: 20 } });
  try {
    await h.runtime.start();
    // Another bot account's memory is stored in the same file but must never be touched by this account.
    h.storage.append('10009', '90001', { id: 'other', at: h.clock.now, senderId: '30001', senderName: '其他群友', text: '另一个账号的记忆', self: false });
    h.event({ text: '小深，生成慢回复', messageId: 301 });
    await waitFor(() => typeof release === 'function');
    const next = h.runtime.clearGroupMemory('90001');
    assert.equal(next.memory.length, 0);
    assert.equal(h.storage.peek('10001', '90001'), undefined);
    release('不应发出');
    await delay(50);
    assert.equal(gateway.sent.length, 0);
    // Memory accumulated by the other account remains intact across clear-all for current account.
    h.storage.append('10001', '90001', { id: 'cur', at: h.clock.now, senderId: '20002', senderName: '小明', text: '当前账号新记忆', self: false });
    h.runtime.clearAllMemory();
    assert.equal(h.storage.peek('10001', '90001'), undefined);
    assert.equal(h.storage.peek('10009', '90001').raw[0].text, '另一个账号的记忆');
    const reloaded = new MemoryStorage(h.dir);
    assert.equal(reloaded.peek('10009', '90001').raw.length, 1);
  } finally { await h.cleanup(); }
});

test('count compaction batches overflow at 220, retains newest 200, and keeps age expiry independent', async () => {
  const gateway = await createGateway();
  const model = new FakeModel(() => '批量摘要');
  const h = createHarness(gateway, { model, config: { probabilityPercent: 0 } });
  const raw = () => h.storage.peek('10001', '90001')?.raw ?? [];
  try {
    await h.runtime.start();
    for (let i = 1; i <= 219; i += 1) {
      h.storage.append('10001', '90001', { id: String(i), at: h.clock.now, senderId: '20002', senderName: '小明', text: `批量消息${i}`, self: false });
    }
    h.runtime.tickMemory();
    assert.equal(model.summaryCalls().length, 0);
    assert.equal(raw().length, 219);
    h.event({ text: '批量消息220', messageId: 220 });
    await waitFor(() => model.summaryCalls().length === 1 && raw().length === 200);
    assert.deepEqual(raw().map((m) => m.text), Array.from({ length: 200 }, (_, i) => `批量消息${i + 21}`));
    assert.equal(gateway.sent.length, 0);
    h.clock.advance(7 * 24 * 60 * 60 * 1000 + 1);
    h.runtime.tickMemory();
    await waitFor(() => model.summaryCalls().length === 2 && raw().length === 0);
  } finally { await h.cleanup(); }
});

test('batch compaction preserves arrivals and failed originals until retry succeeds', async () => {
  const gateway = await createGateway();
  let rejectSummary;
  const model = new FakeModel((_, count) => count === 1
    ? new Promise((_, reject) => { rejectSummary = reject; })
    : '恢复后的批量摘要');
  const h = createHarness(gateway, { model, config: { probabilityPercent: 0 }, runtimeOptions: { summaryRetryMs: 5000 } });
  const raw = () => h.storage.peek('10001', '90001')?.raw ?? [];
  try {
    await h.runtime.start();
    for (let i = 1; i <= 220; i += 1) {
      h.storage.append('10001', '90001', { id: String(i), at: h.clock.now, senderId: '20002', senderName: '小明', text: `重试消息${i}`, self: false });
    }
    h.runtime.tickMemory();
    await waitFor(() => typeof rejectSummary === 'function');
    h.event({ text: '重试消息221', messageId: 221 });
    h.event({ text: '重试消息222', messageId: 222 });
    await waitFor(() => raw().length === 222);
    rejectSummary(new Error('模拟批量摘要失败'));
    await waitFor(() => Boolean(h.runtime.snapshot().memory[0]?.warning));
    assert.equal(raw().length, 222);
    assert.equal(h.runtime.snapshot().memory[0].retryAt, h.clock.now + 5000);
    h.runtime.tickMemory();
    assert.equal(model.summaryCalls().length, 1);
    h.clock.advance(5001);
    h.runtime.tickMemory();
    await waitFor(() => model.summaryCalls().length === 2 && raw().length === 200);
    assert.deepEqual(raw().map((m) => m.text), Array.from({ length: 200 }, (_, i) => `重试消息${i + 23}`));
    assert.deepEqual(h.runtime.snapshot().usage.totals, { replyRequests: 0, summaryRequests: 2, sent: 0, silent: 0, replyFailures: 0, summaryCompleted: 1, summaryFailures: 1 });
    assert.equal(h.runtime.snapshot().memory[0].retryAt, null);
    assert.equal(gateway.sent.length, 0);
  } finally { await h.cleanup(); }
});
