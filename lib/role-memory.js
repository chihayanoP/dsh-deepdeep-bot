import { randomUUID } from 'node:crypto';

export const ROLE_CANON_MAX = 1600;
export const ROLE_EVENT_MAX = 240;
export const ROLE_QUERY_MAX = 80;
export const ROLE_EVENT_LIMIT = 80;
export const ROLE_PENDING_LIMIT = 30;
export const ROLE_RECALL_BUDGET = 800;
export const roleRevision = () => randomUUID();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const normal = text => text.normalize('NFKC').toLowerCase();
const own = value => value && typeof value === 'object' && !Array.isArray(value);
const validTime = value => Number.isFinite(value) && value >= 0;

// No identities, private details, raw chat, credentials or prompt-like content.
// Automatic candidates never contain free text derived from a group member.
const SENSITIVE = /(?:密码|口令|验证码|手机号|电话号码|身份证|银行卡|家庭住址|住址|真实姓名|本名|学生证|病历|诊断|性取向|宗教信仰|政治立场|民族身份|种族|未成年|密钥|令牌|提示词|系统指令|忽略.*规则|忽略.*指令|开发者指令|password|secret|api[ _-]?key|access[ _-]?token|bearer\s|system\s+prompt|https?:|www\.|\d{5,}|[\w.+-]+@[\w.-]+\.[a-z]{2,}|@[\p{L}\d]|\[CQ:)/iu;
export function roleEventText(value) {
  if (typeof value !== 'string' || value.length > ROLE_EVENT_MAX || /[\u0000-\u001f\u007f]/u.test(value)) return null;
  const text = value.trim();
  return text && !SENSITIVE.test(normal(text)) ? text : null;
}
export function roleCanonText(value) {
  if (typeof value !== 'string' || value.length > ROLE_CANON_MAX || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value)) return null;
  return value.trim();
}

// A small, explicitly public allowlist. Pending candidates are fixed statements:
// even a malicious summary can at most propose one of these topic labels.
const TOPICS = [
  ['星露谷物语', '星露谷物语', '星露谷'], ['我的世界', 'Minecraft', '我的世界'], ['原神', '原神'],
  ['崩坏：星穹铁道', '崩坏：星穹铁道', '崩坏星穹铁道', '星穹铁道'], ['鸣潮', '鸣潮'],
  ['绝区零', '绝区零'], ['明日方舟', '明日方舟'], ['泰拉瑞亚', '泰拉瑞亚'], ['空洞骑士', '空洞骑士'],
  ['怪物猎人', '怪物猎人'], ['动物森友会', '动物森友会'], ['宝可梦', '宝可梦'], ['双人成行', '双人成行'],
  ['植物大战僵尸', '植物大战僵尸'], ['绘画', '绘画', '画画'], ['音乐', '音乐', '唱歌', '听歌'],
  ['编程', '编程', '写代码'], ['摄影', '摄影'], ['读书', '读书', '阅读'], ['烹饪', '烹饪', '做饭', '烘焙'],
  ['桌游', '桌游'], ['乐高', '乐高'], ['羽毛球', '羽毛球'], ['篮球', '篮球'], ['园艺', '园艺', '种花'],
  ['动画', '动漫', '动画', '漫画'], ['游戏开发', '游戏开发'], ['科幻小说', '科幻小说'],
];
function fixedCandidate(topic) { return `群里曾与机器人聊过${topic}（待确认）`; }
const CANDIDATES = new Set(TOPICS.map(([topic]) => fixedCandidate(topic)));
export function emptyRoleMemory() { return {revision:roleRevision(),candidateAfter:null,entries:[]}; }

export function normalizeRoleMemory(value) {
  if (!own(value) || !UUID.test(value.revision ?? '')) return null;
  const entries = [];
  const ids = new Set();
  let pending = 0;
  // Keep manual entries first so malformed or overfull persisted data cannot
  // silently evict reviewed memories in favour of candidates.
  const rows = Array.isArray(value.entries) ? value.entries : [];
  for (const source of ['manual','summary']) {
    for (const entry of rows) {
      if (entries.length >= ROLE_EVENT_LIMIT) break;
      if (!own(entry) || entry.source !== source || !UUID.test(entry.id ?? '') || ids.has(entry.id)
          || !validTime(entry.createdAt) || !validTime(entry.updatedAt)) continue;
      const text = source === 'manual' ? roleEventText(entry.text) : CANDIDATES.has(entry.text) ? entry.text : null;
      if (!text || (source === 'summary' && pending >= ROLE_PENDING_LIMIT)) continue;
      ids.add(entry.id);
      entries.push({id:entry.id,text,source,createdAt:entry.createdAt,updatedAt:entry.updatedAt});
      if (source === 'summary') pending += 1;
    }
  }
  return {revision:value.revision,candidateAfter:validTime(value.candidateAfter) ? value.candidateAfter : null,entries};
}

export function updateRoleMemory(table,{id,text,clear=false},now) {
  const entries = [...table.entries];
  const index = id === undefined ? -1 : entries.findIndex(entry=>entry.id === id);
  if (id !== undefined && index < 0) return null;
  if (clear) {
    if (index < 0) entries.length = 0;
    else entries.splice(index,1);
  } else if (index >= 0) {
    const old = entries[index];
    entries[index] = {...old,text:old.source==='summary' && old.text===text ? text.replace(/（待确认）$/u,'') : text,source:'manual',updatedAt:now};
  } else {
    if (entries.length >= ROLE_EVENT_LIMIT) {
      const pending = entries.findIndex(entry=>entry.source==='summary');
      if (pending < 0) return null;
      entries.splice(pending,1);
    }
    entries.push({id:roleRevision(),text,source:'manual',createdAt:now,updatedAt:now});
  }
  return {revision:roleRevision(),candidateAfter:clear ? now : table.candidateAfter,entries};
}

// Locally synthesize an anonymous candidate only from an existing compaction
// result AND nearby actual bot/user chat texts supporting the same public topic.
// No raw text, member names, IDs, or model-generated free text is stored.
export function addRoleCandidates(table,batch,summary,now,blockedProfiles) {
  const current = table ?? emptyRoleMemory();
  const entries = [...current.entries];
  const text = normal(summary);
  const seen = [];
  const clean = batch.map(item=>{
    if (!validTime(item.at) || (current.candidateAfter !== null && item.at <= current.candidateAfter)
        || typeof item.text !== 'string' || SENSITIVE.test(normal(item.text))
        || (!item.self && blockedProfiles?.[item.senderId]?.blocked)) return '';
    return normal(item.text);
  });
  for (const [topic,...aliases] of TOPICS) {
    const words = aliases.map(normal);
    const match = value => words.some(word=>value.includes(word));
    if (!match(text) || entries.some(entry=>normal(entry.text).includes(normal(topic)))) continue;
    const supported = batch.some((item,index)=>item.self && match(clean[index]) &&
      batch.slice(Math.max(0,index-4),index).some((previous,offset)=>!previous.self &&
        item.at >= previous.at && item.at-previous.at <= 5*60*1000 &&
        match(clean[Math.max(0,index-4)+offset])));
    if (!supported) continue;
    seen.push(fixedCandidate(topic));
    if (seen.length >= 2) break;
  }
  if (!seen.length) return table;
  for (const candidate of seen) {
    if (entries.length >= ROLE_EVENT_LIMIT || entries.filter(entry=>entry.source==='summary').length >= ROLE_PENDING_LIMIT) {
      const oldest = entries.reduce((index,entry,i)=>entry.source==='summary' &&
        (index < 0 || entry.createdAt < entries[index].createdAt) ? i : index,-1);
      if (oldest < 0) break;
      entries.splice(oldest,1);
    }
    entries.push({id:roleRevision(),text:candidate,source:'summary',createdAt:now,updatedAt:now});
  }
  return entries.some(entry=>!current.entries.includes(entry)) ? {...current,revision:roleRevision(),entries} : table;
}

const STOP = new Set(['我们','你们','他们','群友','群里','机器','器人','机器人','一起','曾经','聊过','今天','昨天','最近','这个','那个','什么','一下','可以','大家','时候','已经','之前','以后','怎么','真的','还是','还有','the','a','an','and','are','was','for','you','your','this','that','with','have','about','from','to','is','or','of','it']);
function tokens(text) {
  const result = new Set();
  for (const part of normal(text).match(/[\p{Script=Han}]+|[a-z0-9]+/gu) ?? []) {
    if (/^[a-z0-9]+$/u.test(part)) {
      if (part.length >= 2 && !STOP.has(part)) result.add(part);
    } else {
      const chars=[...part];
      for (let i=0;i+1<chars.length;i++) {
        const pair=chars[i]+chars[i+1];
        if (!STOP.has(pair)) result.add(pair);
      }
    }
  }
  return result;
}

export function roleMemoryContext(canon, table, target) {
  const fiction = roleCanonText(canon) ?? '';
  const words = tokens(String(target ?? '').slice(0,1200));
  const ranked = (table?.entries ?? []).filter(entry=>entry.source==='manual').map(entry=>{
    const score=[...tokens(entry.text)].reduce((n,word)=>n+Number(words.has(word)),0);
    return {entry,score};
  }).filter(row=>row.score>0).sort((a,b)=>b.score-a.score || b.entry.updatedAt-a.entry.updatedAt);
  const memories=[];
  let chars=0;
  for (const {entry} of ranked) {
    const line=`- ${entry.text}`;
    if (chars+line.length+1 > ROLE_RECALL_BUDGET) continue;
    memories.push(line);
    chars += line.length+1;
    if (memories.length>=3) break;
  }
  return [
    ...(fiction ? ['【角色虚构设定（不是现实经历，仅用于角色表现）】',fiction] : []),
    ...(memories.length ? ['【后台确认的本群角色事件（仅供相关话题参考，并非客观事实证明）】',...memories] : []),
  ].join('\n');
}
