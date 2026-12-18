const CQ_AT_RE = /\[CQ:at,(?:[^\]]*?,)?qq=([^,\]]+)[^\]]*\]/g;
const CQ_ANY_RE = /\[CQ:[^\]]+\]/g;

function decodeBasicEntities(text) {
  return text
    .replace(/&#91;/g, '[')
    .replace(/&#93;/g, ']')
    .replace(/&#44;/g, ',')
    .replace(/&amp;/g, '&');
}

function plainFromString(message) {
  return decodeBasicEntities(String(message ?? '').replace(CQ_ANY_RE, '')).trim();
}

export function extractText(event) {
  if (Array.isArray(event?.message)) {
    return event.message
      .filter((segment) => segment && segment.type === 'text' && typeof segment.data?.text === 'string')
      .map((segment) => segment.data.text)
      .join('')
      .trim();
  }
  if (typeof event?.message === 'string') return plainFromString(event.message);
  if (typeof event?.raw_message === 'string') return plainFromString(event.raw_message);
  return '';
}

export function atTargets(event) {
  const targets = [];
  if (Array.isArray(event?.message)) {
    for (const segment of event.message) {
      if (segment?.type === 'at' && segment.data?.qq !== undefined) targets.push(String(segment.data.qq));
    }
  } else if (typeof event?.message === 'string') {
    for (const match of event.message.matchAll(CQ_AT_RE)) targets.push(String(match[1]));
  } else if (typeof event?.raw_message === 'string') {
    for (const match of event.raw_message.matchAll(CQ_AT_RE)) targets.push(String(match[1]));
  }
  return targets;
}

export function normalizeGroupEvent(event, { botQQ, names = [] }) {
  if (!event || event.post_type !== 'message' || event.message_type !== 'group') return null;
  const groupId = String(event.group_id ?? '');
  const senderId = String(event.user_id ?? event.sender?.user_id ?? '');
  const selfId = String(event.self_id ?? botQQ);
  if (!/^\d+$/.test(groupId) || !senderId) return null;
  if (senderId === selfId || senderId === String(botQQ)) return null;
  if (event.sender?.is_bot === true || event.sender?.bot === true || event.is_bot === true) return null;
  const text = extractText(event);
  if (!text) return null;
  const lowered = text.toLocaleLowerCase();
  const targets = atTargets(event);
  const botId = String(botQQ);
  const byAt = targets.some((target) => target === botId);
  const atOthers = targets.some((target) => target !== botId);
  const byName = names.some((name) => name && lowered.includes(name.toLocaleLowerCase()));
  return {
    id: String(event.message_id ?? ''),
    groupId,
    senderId,
    senderName: String(event.sender?.card || event.sender?.nickname || senderId),
    text,
    at: Number.isFinite(event.time) ? event.time * 1000 : Date.now(),
    direct: byAt || byName,
    byAt,
    byName,
    atOthers,
  };
}

export const SILENCE_MARKER = '[不接话]';

const SILENCE_SPELLINGS = new Set([SILENCE_MARKER, '【不接话】', '［不接话］']);

function comparableSilenceChoice(raw) {
  let text = String(raw ?? '').replace(/\r\n?/g, '\n').trim();
  if (text.startsWith('```') && text.endsWith('```')) text = text.replace(/^```[^\n]*\n?/, '').replace(/```$/, '').trim();
  for (const [open, close] of [['“', '”'], ['"', '"'], ["'", "'"], ['「', '」'], ['『', '』']]) {
    if (text.length > open.length + close.length && text.startsWith(open) && text.endsWith(close)) {
      text = text.slice(open.length, -close.length).trim();
      break;
    }
  }
  return text.replace(/[。．.!！?？~～…]+$/u, '').trim();
}

export function isSilenceOutput(raw) {
  return SILENCE_SPELLINGS.has(comparableSilenceChoice(raw));
}

export function mentionsSilenceChoice(raw) {
  const text = comparableSilenceChoice(raw);
  return [...SILENCE_SPELLINGS].some((marker) => text.includes(marker));
}

export function cleanGeneratedText(raw, maxChars) {
  let text = String(raw ?? '').replace(/\r\n?/g, '\n').trim();
  text = text.replace(/^(?:机器人|助手|assistant|AI)\s*[：:]\s+/iu, '').trim();
  if ((text.startsWith('“') && text.endsWith('”')) || (text.startsWith('"') && text.endsWith('"'))) text = text.slice(1, -1).trim();
  if (text.startsWith('```') && text.endsWith('```')) text = text.replace(/^```[^\n]*\n?/, '').replace(/```$/, '').trim();
  if (text === '') return { ok: false, reason: '模型返回了空内容' };
  if ([...text].length > maxChars) return { ok: false, reason: `模型返回内容过长（${[...text].length} 字，上限 ${maxChars} 字）` };
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(text)) return { ok: false, reason: '模型返回内容包含不可发送的控制字符' };
  return { ok: true, text };
}

export function oneLine(text, max = 80) {
  return String(text ?? '').replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}
