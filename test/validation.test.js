import test from 'node:test';
import assert from 'node:assert/strict';
import { validateConfig, validateGatewayUrl, ValidationError, validateTokenInput } from '../lib/validation.js';
import { normalizeGroupEvent, cleanGeneratedText, extractText } from '../lib/protocol.js';

const valid = { botQQ: '123456789', gatewayUrl: 'ws://127.0.0.1:3001', activeGroups: ['90001'], botNames: ['小深', 'DeepPal'], persona: '热心、简洁。', probabilityPercent: 5, cooldownSeconds: 60, hourlyLimit: 6 };

test('configuration validation trims and dedupes names/groups and preserves chosen defaults', () => {
  const out = validateConfig({ ...valid, botQQ: ' 123456789 ', activeGroups: ['90001', '90001', '90002'], botNames: [' 小深 ', '小深', 'DeepPal'], persona: '  人设  ' }, {}, { token: '' });
  assert.equal(out.botQQ, '123456789');
  assert.deepEqual(out.activeGroups, ['90001', '90002']);
  assert.deepEqual(out.botNames, ['小深', 'DeepPal']);
  assert.equal(out.persona, '人设');
  assert.equal(out.probabilityPercent, 5);
  assert.equal(out.cooldownSeconds, 60);
  assert.equal(out.hourlyLimit, 6);
  assert.equal(out.ordinaryAttemptLimit, 0);
  // Older saved configs without follow-up or model settings pick up the enabled defaults.
  assert.equal(out.chatWindowSeconds, 180);
  assert.equal(out.chatMaxReplies, 10);
  assert.equal(out.modelProvider, '');
  assert.equal(out.modelId, '');
  const pinned = validateConfig({ ...valid, modelProvider: ' sili ', modelId: ' Qwen/Qwen3-8B ' }, {}, { token: '' });
  assert.equal(pinned.modelProvider, 'sili');
  assert.equal(pinned.modelId, 'Qwen/Qwen3-8B');
  const cleared = validateConfig({ ...valid, modelProvider: '', modelId: '' }, {}, { token: '' });
  assert.equal(cleared.modelProvider, '');
  assert.equal(cleared.modelId, '');
  const explicit = validateConfig({ ...valid, chatWindowSeconds: '0', chatMaxReplies: '3' }, {}, { token: '' });
  assert.equal(explicit.chatWindowSeconds, 0);
  assert.equal(explicit.chatMaxReplies, 3);
});

test('validation rejects unsafe or malformed account, gateway, names, persona and rate values', () => {
  const cases = [
    [{ botQQ: '123' }, 'botQQ'], [{ botQQ: '0123456' }, 'botQQ'], [{ botQQ: '1234567890123' }, 'botQQ'],
    [{ gatewayUrl: 'http://127.0.0.1:3001' }, 'gatewayUrl'], [{ gatewayUrl: 'not a url' }, 'gatewayUrl'], [{ gatewayUrl: 'ws://user:pass@127.0.0.1:3001' }, 'gatewayUrl'],
    [{ activeGroups: ['abc'] }, 'activeGroups'], [{ activeGroups: ['01234'] }, 'activeGroups'],
    [{ botNames: [] }, 'botNames'], [{ botNames: [' ', '深'] }, 'botNames'], [{ botNames: ['a'.repeat(25)] }, 'botNames'],
    [{ persona: '   ' }, 'persona'], [{ persona: '字'.repeat(4001) }, 'persona'],
    [{ probabilityPercent: 101 }, 'probabilityPercent'], [{ probabilityPercent: 1.5 }, 'probabilityPercent'], [{ probabilityPercent: -1 }, 'probabilityPercent'],
    [{ cooldownSeconds: -1 }, 'cooldownSeconds'], [{ cooldownSeconds: 86401 }, 'cooldownSeconds'], [{ hourlyLimit: -1 }, 'hourlyLimit'], [{ hourlyLimit: 1001 }, 'hourlyLimit'], [{ ordinaryAttemptLimit: -1 }, 'ordinaryAttemptLimit'], [{ ordinaryAttemptLimit: 1001 }, 'ordinaryAttemptLimit'], [{ ordinaryAttemptLimit: '' }, 'ordinaryAttemptLimit'],
    [{ chatWindowSeconds: -1 }, 'chatWindowSeconds'], [{ chatWindowSeconds: 3601 }, 'chatWindowSeconds'], [{ chatWindowSeconds: 1.5 }, 'chatWindowSeconds'], [{ chatWindowSeconds: 'abc' }, 'chatWindowSeconds'],
    [{ chatMaxReplies: -1 }, 'chatMaxReplies'], [{ chatMaxReplies: 51 }, 'chatMaxReplies'], [{ chatMaxReplies: 1.5 }, 'chatMaxReplies'], [{ chatMaxReplies: '' }, 'chatMaxReplies'],
    [{ modelProvider: 'sili', modelId: '' }, 'modelId'], [{ modelProvider: '', modelId: 'Qwen/Qwen3-8B' }, 'modelProvider'], [{ modelProvider: 1 }, 'modelProvider'], [{ modelId: ['x'] }, 'modelId'],
    [{ modelProvider: 'a'.repeat(129) }, 'modelProvider'], [{ modelId: 'm'.repeat(257) }, 'modelId'], [{ modelProvider: 'sili\nx' }, 'modelProvider'], [{ modelId: 'bad\u0007id' }, 'modelId'],
  ];
  for (const [patch, field] of cases) {
    assert.throws(() => validateConfig({ ...valid, ...patch }, {}, { token: '' }), (error) => error instanceof ValidationError && error.field === field, JSON.stringify(patch));
  }
});

test('gateway requires authentication beyond loopback, including when clearing token; token input rejects newlines', () => {
  assert.equal(validateGatewayUrl('ws://127.0.0.1:3001/', ''), 'ws://127.0.0.1:3001');
  assert.equal(validateGatewayUrl('ws://localhost:3001', ''), 'ws://localhost:3001');
  assert.equal(validateGatewayUrl('ws://[::1]:3001', ''), 'ws://[::1]:3001');
  assert.throws(() => validateGatewayUrl('wss://127.0.0.1:3001', ''));
  assert.throws(() => validateGatewayUrl('ws://192.168.1.9:3001', ''));
  assert.equal(validateGatewayUrl('wss://bot.example.test/onebot', 'secret-token'), 'wss://bot.example.test/onebot');
  assert.throws(() => validateConfig({ ...valid, gatewayUrl: 'wss://bot.example.test/onebot' }, {}, { token: '', tokenConfigured: true, clearToken: true }), (error) => error.field === 'accessToken');
  assert.equal(validateTokenInput(' abc '), 'abc');
  assert.throws(() => validateTokenInput('a\nb'), (error) => error.field === 'accessToken');
});

test('OneBot event parsing: segments, CQ string, true @, text names, own and bot messages, plain text extraction', () => {
  const bot = { botQQ: '10001', names: ['小深', 'DeepPal'] };
  const at = normalizeGroupEvent({ post_type: 'message', message_type: 'group', group_id: 90001, user_id: 20002, self_id: 10001, message_id: 5, time: 1700000000, message: [{ type: 'at', data: { qq: 10001 } }, { type: 'text', data: { text: ' 你好' } }, { type: 'image', data: { url: 'x' } }], sender: { nickname: '甲' } }, bot);
  assert.equal(at.text, '你好');
  assert.equal(at.direct, true);
  assert.equal(at.byAt, true);
  assert.equal(at.byName, false);
  const byName = normalizeGroupEvent({ post_type: 'message', message_type: 'group', group_id: 90001, user_id: 20002, self_id: 10001, message_id: 6, time: 1700000000, message: [{ type: 'text', data: { text: '问一下deepPal同学' } }] }, bot);
  assert.equal(byName.direct, true);
  assert.equal(byName.byName, true);
  assert.equal(byName.byAt, false);
  const cq = normalizeGroupEvent({ post_type: 'message', message_type: 'group', group_id: '90001', user_id: '20002', self_id: '10001', raw_message: '[CQ:at,qq=10001] 在吗 &amp; 哈', message: '[CQ:at,qq=10001] 在吗 &amp; 哈' }, bot);
  assert.equal(cq.text, '在吗 & 哈');
  assert.equal(cq.byAt, true);
  const atOther = normalizeGroupEvent({ post_type: 'message', message_type: 'group', group_id: 90001, user_id: 20002, self_id: 10001, message_id: 7, message: [{ type: 'at', data: { qq: '20003' } }, { type: 'text', data: { text: ' 你那边怎么样' } }] }, bot);
  assert.equal(atOther.direct, false);
  assert.equal(atOther.atOthers, true);
  assert.equal(at.atOthers, false);
  assert.equal(byName.atOthers, false);
  assert.equal(normalizeGroupEvent({ post_type: 'message', message_type: 'group', group_id: 90001, user_id: 10001, self_id: 10001, message: '自己' }, bot), null);
  assert.equal(normalizeGroupEvent({ post_type: 'message', message_type: 'private', group_id: 90001, user_id: 20002, self_id: 10001, message: '私聊' }, bot), null);
  assert.equal(normalizeGroupEvent({ post_type: 'message_sent', message_type: 'group', group_id: 90001, user_id: 10001, self_id: 10001, message: '自己的回显' }, bot), null);
  assert.equal(normalizeGroupEvent({ post_type: 'message', message_type: 'group', group_id: 90001, user_id: 20003, self_id: 10001, message: '机器人', sender: { is_bot: true } }, bot), null);
  assert.equal(normalizeGroupEvent({ post_type: 'message', message_type: 'group', group_id: 90001, user_id: 20002, self_id: 10001, message: [{ type: 'image', data: { url: 'x' } }] }, bot), null);
  assert.equal(extractText({ message: [{ type: 'text', data: { text: 'a' } }, { type: 'face', data: { id: 1 } }, { type: 'text', data: { text: 'b' } }] }), 'ab');
});

test('generated output is cleaned conservatively and rejected when empty, overlong or containing control characters', () => {
  assert.deepEqual(cleanGeneratedText('  “今天也要开心呀。”  ', 300), { ok: true, text: '今天也要开心呀。' });
  assert.deepEqual(cleanGeneratedText('机器人： 好的呀', 300), { ok: true, text: '好的呀' });
  assert.deepEqual(cleanGeneratedText('```text\n好的\n```', 300), { ok: true, text: '好的' });
  assert.equal(cleanGeneratedText('  \n ', 300).ok, false);
  assert.equal(cleanGeneratedText('字'.repeat(301), 300).ok, false);
  assert.equal(cleanGeneratedText('你好\u0007坏', 300).ok, false);
});
