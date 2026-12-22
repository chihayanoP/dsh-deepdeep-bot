import { createHash } from 'node:crypto';
import { isPlainObject } from './defaults.js';

export const NEUTRAL = 50;
export const MEMBER_LIMIT = 5000;
const CHANGE_INTERVAL = 5 * 60 * 1000;
const FRIENDLY = /(?:谢谢(?:你|啦|了)?|感谢(?:你|啦)?|辛苦了|你真棒|你太棒了|你好厉害|你太可爱了|喜欢你|爱你啦)/u;
const HOSTILE = /(?:你(?:真|就是|是个|个)?(?:废物|垃圾|傻[逼比]|蠢货)|滚开|闭嘴|你去死)/u;
const EXPLICIT_HELP = /(?:救命|紧急|求助|帮(?:我|忙)|怎么(?:办|解决)|如何|能否|请问|[？?])/u;
export const validMemberId = id => /^\d{1,20}$/.test(String(id));
const safeName = name => String(name ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 80);
const validTime = n => Number.isFinite(n) && n >= 0 ? n : null;
const scoreValue = n => Number.isInteger(n) && n >= 0 && n <= 100 ? n : NEUTRAL;
const nonnegativeInt = n => Number.isSafeInteger(n) && n >= 0 ? n : 0;

function memberKey(message, at) {
  return createHash('sha256').update(JSON.stringify([String(message.senderId).slice(0,20), String(message.id ?? '').slice(0,100), at])).digest('hex').slice(0,24);
}

function fresh(message, at) {
  return { key: memberKey(message,at), name: safeName(message.senderName), score: NEUTRAL, seenAt: validTime(at), changeAt: null, reason: '初始', version: 0 };
}

export function normalizeMembers(value) {
  const result = Object.create(null);
  if (!isPlainObject(value)) return result;
  let count = 0;
  for (const [id, member] of Object.entries(value)) {
    if (count >= MEMBER_LIMIT) break;
    if (!validMemberId(id) || !isPlainObject(member)) continue;
    count += 1;
    result[id] = { key: /^[a-f0-9]{24}$/.test(member.key ?? '') ? member.key : memberKey({senderId:id,id:'legacy'},member.seenAt ?? 0), name: safeName(member.name), score: scoreValue(member.score), seenAt: validTime(member.seenAt), changeAt: validTime(member.changeAt), reason: ['初始','友好互动','不友好互动','正常交流','后台调整'].includes(member.reason) ? member.reason : '初始', version: nonnegativeInt(member.version) };
  }
  return result;
}

// Older data knows only its currently retained raw participants; never invent IDs from summaries.
export function seedMembers(raw, botId) {
  const result = Object.create(null);
  for (const item of raw ?? []) {
    if (item.self || String(item.senderId) === String(botId)) continue;
    observeMember(result, item, item.at);
  }
  return result;
}

export function observeMember(members, message, now) {
  const id = String(message.senderId);
  if (!validMemberId(id)) return null;
  if (!Object.hasOwn(members,id)) {
    if (Object.keys(members).length >= MEMBER_LIMIT) return null;
    members[id] = fresh(message, now);
  }
  const member = members[id];
  if (member.seenAt === null || now >= member.seenAt) {
    member.seenAt = validTime(now);
    member.name = safeName(message.senderName) || member.name;
  }
  return member;
}

export function updateScore(member, delta, reason, now) {
  if (!member || !delta || (member.changeAt !== null && now - member.changeAt < CHANGE_INTERVAL)) return false;
  const next = Math.max(0, Math.min(100, member.score + delta));
  if (next === member.score) return false;
  member.score = next;
  member.changeAt = now;
  member.reason = reason;
  member.version += 1;
  return true;
}

// Deliberately conservative: only standalone direct bot-addressed language, no group-wide sentiment,
// inferred identity traits, model grading, links/quotes, or other people's @ mentions.
export function directSignal(message) {
  if (!message.byAt || message.atOthers || message.text.length > 120 || /[“”「」『』"'\n]|https?:\/\//u.test(message.text)) return null;
  const text = message.text.trim();
  if ((HOSTILE.test(text) || /^(?:傻[逼比]|废物|垃圾机器人)[。！!！~～]*$/u.test(text)) && !/别(?:说|骂)|不要|不是|没有|有人|他说|她说|求助|帮(?:我|忙)|怎么|如何|解释|翻译|意思/u.test(text)) return { delta: -8, reason: '不友好互动' };
  if (FRIENDLY.test(text) && !/不(?:用|必|想|喜欢|谢)|反讽|才怪/u.test(text)) return { delta: 4, reason: '友好互动' };
  return null;
}

export function relationship(score = NEUTRAL) {
  if (score < 20) return { label: '很冷淡', ordinaryFactor: 0, followupIgnore: .75, directIgnore: .35, style: '明显冷淡、短句、不主动延伸闲聊；保持基本礼貌，不羞辱、不报复。' };
  if (score < 40) return { label: '冷淡', ordinaryFactor: .4, followupIgnore: .35, directIgnore: 0, style: '语气疏淡、简短，少用称呼、表情和追问，不刻意延续闲聊。' };
  if (score < 70) return { label: '普通', ordinaryFactor: 1, followupIgnore: 0, directIgnore: 0, style: '自然、普通群友的语气，按原人设回应。' };
  if (score < 85) return { label: '友好', ordinaryFactor: 1.5, followupIgnore: 0, directIgnore: 0, style: '更自然地热情接话，偶尔回应熟悉的梗，表达关心但不假装现实关系。' };
  return { label: '热情', ordinaryFactor: 2, followupIgnore: 0, directIgnore: 0, style: '更热情活泼、积极接住话题，偶尔熟悉称呼或表情；不要过分亲密、讨好或编造共同经历。' };
}

export function ignoreProbability(score, kind, message) {
  if (EXPLICIT_HELP.test(message.text)) return 0;
  const tier = relationship(score);
  return kind === 'direct' ? tier.directIgnore : kind === 'followup' ? tier.followupIgnore : 0;
}
