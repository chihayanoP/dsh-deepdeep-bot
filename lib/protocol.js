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

// Parse only declared reply/image message segments, never nested forwarded history.
export function mediaParts(event) {
  let parts;
  if (Array.isArray(event?.message)) parts=event.message;
  else {
    const raw=typeof event?.message==='string' ? event.message : event?.raw_message;
    parts=[];
    if (typeof raw==='string') {
      for (const m of raw.matchAll(/\[CQ:(reply|image),([^\]]*)\]/g)) {
        const data=Object.create(null);
        for (const item of m[2].split(',')) {
          const at=item.indexOf('=');
          if (at>0) data[item.slice(0,at)]=decodeBasicEntities(item.slice(at+1));
        }
        parts.push({type:m[1],data});
      }
    }
  }
  let replyId=null, imageCount=0, image=null;
  for (const segment of parts) {
    const data=segment?.data;
    if (!data) continue;
    if (segment.type==='reply' && replyId===null && /^-?\d{1,20}$/.test(String(data.id ?? ''))) replyId=String(data.id);
    if (segment.type==='image') {
      imageCount=Math.min(99,imageCount+1);
      if (image) continue;
      const file=typeof data.file==='string' ? data.file : '';
      const url=typeof data.url==='string' && data.url.length<=4096 ? data.url : /^https:\/\//i.test(file) && file.length<=4096 ? file : '';
      const fileId=typeof data.file_id==='string' && data.file_id.length<=210 ? data.file_id : file.length<=210 ? file : '';
      const candidate=[data.base64,file,url].find(v=>typeof v==='string' && (v===data.base64 || /^base64:\/\/|^data:image\//i.test(v)));
      image={url, fileId, inline:typeof candidate==='string' && candidate.length<=2800000 ? candidate : ''};
    }
  }
  return {replyId,imageCount,image};
}

/** Only exact local message ids in the current group's retained raw window. */
export function resolveLocalReply(raw, replyId) {
  if (!replyId || !Array.isArray(raw)) return null;
  const matches=raw.filter(item=>item.self ? item.id===`self-${replyId}` : item.id===replyId);
  if (matches.length!==1) return null;
  const item=matches[0];
  return {self:item.self===true,senderName:oneLine(item.senderName,30),text:oneLine(item.text,450)};
}

export function normalizeGroupEvent(event, { botQQ, names = [], visionEnabled = false }) {
  if (!event || event.post_type !== 'message' || event.message_type !== 'group') return null;
  const groupId = String(event.group_id ?? '');
  const senderId = String(event.user_id ?? event.sender?.user_id ?? '');
  const selfId = String(event.self_id ?? botQQ);
  if (!/^\d+$/.test(groupId) || !senderId) return null;
  if (senderId === selfId || senderId === String(botQQ)) return null;
  if (event.sender?.is_bot === true || event.sender?.bot === true || event.is_bot === true) return null;
  const plain = extractText(event).replace(/https?:\/\/(?:gchat\.qpic\.cn|multimedia\.nt\.qq\.com\.cn|c2cpicdw\.qpic\.cn)\/[^\s]+/gi,'[QQ 图片链接已隐藏]');
  const { replyId, imageCount, image } = mediaParts(event);
  const lowered = plain.toLocaleLowerCase();
  const targets = atTargets(event);
  const botId = String(botQQ);
  const byAt = targets.some((target) => target === botId);
  const atOthers = targets.some((target) => target !== botId);
  const byName = names.some((name) => name && lowered.includes(name.toLocaleLowerCase()));
  // Image-only messages can answer an explicit mention/reply or a live chat.
  // The runtime opts into image-only events when visual input is enabled.
  if (!plain && !replyId && !(imageCount && (byAt || visionEnabled))) return null;
  const text=plain || (imageCount ? '[图片]' : '[引用消息]');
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
    replyId, byReply:false, imageCount, image:visionEnabled ? image : null, hasText:Boolean(plain),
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
