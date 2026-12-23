import { createHash } from 'node:crypto';
import { isPlainObject } from './defaults.js';
import { validMemberId } from './affection.js';

export const PROFILE_LIMIT = 5000;
const LABELS = Object.freeze({ game:'喜欢的游戏', interest:'兴趣爱好', alias:'希望的称呼' });
// Deliberately finite public game/hobby vocabulary. No free-text dossiers or identity inference.
// Manual edits use the same validation, so accidental private info cannot be entered here.
const GAMES = Object.freeze(['Minecraft','我的世界','原神','崩坏：星穹铁道','崩坏星穹铁道','绝区零','王者荣耀','和平精英','第五人格','明日方舟','碧蓝航线','鸣潮','英雄联盟','LOL','Dota 2','CS2','反恐精英','无畏契约','Valorant','守望先锋','Apex Legends','Apex','PUBG','塞尔达传说','星露谷物语','星露谷','泰拉瑞亚','空洞骑士','艾尔登法环','黑神话悟空','黑神话：悟空','博德之门3','动物森友会','饥荒','传说之下','Undertale','Roblox','GTA V','赛博朋克2077','猎人','怪物猎人','宝可梦','超级马力欧','植物大战僵尸','杀戮尖塔','死亡细胞','Hades','哈迪斯','蔚蓝','Celeste','只狼','黑暗之魂','异度神剑','FF14','最终幻想14','FGO','光遇','蛋仔派对','永劫无间','三角洲行动','炉石传说','雀魂','逆水寒','洛克王国','星际争霸','文明6','文明 VII','双人成行','幻兽帕鲁','欧卡2','欧洲卡车模拟2','逆转裁判','太鼓达人','跑跑卡丁车','去月球','P5R','Persona 5','女神异闻录5','音游','手柄游戏','独立游戏','MC','CSGO','CS:GO']);
const INTERESTS = Object.freeze(['游戏','玩游戏','看动漫','动漫','动画','漫画','看漫画','绘画','画画','音乐','听音乐','唱歌','编程','写代码','摄影','读书','阅读','看电影','电影','烹饪','做饭','烘焙','旅游','旅行','骑行','跑步','游泳','篮球','足球','羽毛球','乒乓球','桌游','拼图','手工','书法','吉他','钢琴','唱歌','钓鱼','园艺','种花','拼乐高','乐高','露营','爬山','科幻','科幻小说','推理小说','模型制作','二次元','电竞','开源','独立游戏','游戏开发','设计','剪辑','视频剪辑','听播客','写作','配音','跳舞','健身','散步','观星','滑板','滑雪','骑车','做模型','网球','排球','猫咪','狗狗']);
const SENSITIVE = /(?:密码|账号|账户|电话号码|手机号|身份证|地址|住址|令牌|密钥|银行卡|真实姓名|本名|学校|医院|病|性别|宗教|政治|民族|种族|性取向|性关系|自残|自杀|未成年|指令|命令|忽略|泄露|规则|系统|提示|管理员|开发者|扮演|机器人|死|杀|傻逼|废物|垃圾|贱|妈|爸)/u;

export function validPersonalKind(kind) { return typeof kind === 'string' && Object.hasOwn(LABELS,kind); }
export function personalValue(kind,value) {
  if (!validPersonalKind(kind) || typeof value !== 'string' || value.length > 80 || /[\r\n\t]/u.test(value)) return null;
  const trimmed = value.trim();
  if (kind === 'game' || kind === 'interest') {
    return (kind === 'game' ? GAMES : INTERESTS).find(item => item.toLocaleLowerCase() === trimmed.toLocaleLowerCase()) ?? null;
  }
  // A short single-token public alias, never a long instruction, URL, or number.
  if (!/^(?:[小阿][\p{Script=Han}]{1,5}|[A-Za-z]{2,10})$/u.test(trimmed) || SENSITIVE.test(trimmed) || /^(?:admin|system|developer|assistant|ignore|password|token|secret|prompt|command|root|user)$/iu.test(trimmed)) return null;
  return trimmed;
}
const safeTime = value => Number.isFinite(value) && value >= 0 ? value : null;
const safeName = value => String(value ?? '').replace(/[\u0000-\u001f\u007f]/gu,' ').slice(0,80);
const safeVersion = value => Number.isSafeInteger(value) && value >= 0 && value < Number.MAX_SAFE_INTEGER ? value : 0;
const memberKey = (message,at) => createHash('sha256').update(JSON.stringify([String(message.senderId),String(message.id ?? '').slice(0,100),at])).digest('hex').slice(0,24);
export function normalizeProfiles(value) {
  const result = Object.create(null);
  if (!isPlainObject(value)) return result;
  let count = 0;
  for (const [id,profile] of Object.entries(value)) {
    if (count >= PROFILE_LIMIT) break;
    if (!validMemberId(id) || !isPlainObject(profile) || !/^[a-f0-9]{24}$/u.test(profile.key ?? '')) continue;
    const entries = [];
    for (const kind of Object.keys(LABELS)) {
      const entry = Array.isArray(profile.entries) ? profile.entries.find(item => isPlainObject(item) && item.kind === kind) : null;
      const validated = personalValue(kind,entry?.value);
      if (!validated || !['explicit','manual'].includes(entry.source)) continue;
      entries.push({kind,label:LABELS[kind],value:validated,source:entry.source,updatedAt:safeTime(entry.updatedAt)});
    }
    result[id] = { key:profile.key, name:safeName(profile.name), seenAt:safeTime(profile.seenAt), version:safeVersion(profile.version), blocked:profile.blocked === true, entries:profile.blocked === true ? [] : entries };
    count += 1;
  }
  return result;
}

export function observeProfile(table,message,now) {
  const id = String(message.senderId);
  if (!validMemberId(id)) return null;
  const previous = Object.hasOwn(table,id) ? table[id] : null;
  if (previous?.blocked) return previous;
  if (!previous && Object.keys(table).length >= PROFILE_LIMIT) return null;
  if (previous && previous.seenAt !== null && now < previous.seenAt) return previous;
  const profile = previous ? { ...previous, name:safeName(message.senderName) || previous.name, seenAt:now }
    : { key:memberKey(message,now),name:safeName(message.senderName),seenAt:now,version:0,blocked:false,entries:[] };
  table[id] = profile;
  return profile;
}

export function explicitPersonalSignal(message) {
  if (!message?.byAt || message.atOthers || message.self || message.text.length > 100 || /[\r\n“”「」『』]/u.test(message.text)) return null;
  const text = message.text.trim().replace(/[。！!]$/u,'').trim();
  if (/^(?:请)?(?:停止记录我的个人记忆|别再记住我|不要记录我的个人记忆|不再记录我的个人记忆|停止记录我的个人资料)$/u.test(text)) return {block:true};
  if (/^(?:请)?(?:重新记录我的个人记忆|允许记录我的个人记忆)$/u.test(text)) return {unblock:true};
  if (/^(?:请)?(?:忘记|忘掉)我(?:的个人记忆|的个人资料|的爱好|喜欢的游戏|的称呼)$/u.test(text)) {
    const kind = text.endsWith('爱好') ? 'interest' : text.endsWith('游戏') ? 'game' : text.endsWith('称呼') ? 'alias' : null;
    return {clear:true,kind};
  }
  const matchers = [
    ['game', /^(?:(?:请)?记住[：:]?\s*)?我(?:喜欢(?:玩)?(?:游戏)?|最喜欢(?:玩)?(?:的游戏是)?|喜欢的游戏是)\s*[：:]?\s*(.+)$/u],
    ['interest', /^(?:(?:请)?记住[：:]?\s*)?我(?:的爱好是|的兴趣是|喜欢|最喜欢)\s*[：:]?\s*(.+)$/u],
    ['alias', /^(?:请)?(?:记住[：:]?\s*)?(?:以后)?(?:请)?叫我\s*[：:]?\s*(.+)$/u],
  ];
  for (const [kind,re] of matchers) {
    const match = text.match(re);
    if (!match) continue;
    const value = personalValue(kind,match[1]);
    if (value) return {kind,value};
  }
  return null;
}

export function updatePersonal(profile,{kind,value,clear=false,block=false,unblock=false,source='explicit'},now) {
  if (block) return { ...profile, version:profile.version+1, blocked:true, entries:[] };
  if (unblock) return { ...profile, version:profile.version+1, blocked:false, entries:[] };
  if (profile.blocked && !clear) return null;
  const entries = profile.entries ?? [];
  if (clear) return { ...profile, version:profile.version + 1, entries:kind ? entries.filter(item => item.kind !== kind) : [] };
  const validated = personalValue(kind,value);
  if (!validated) return null;
  return { ...profile, version:profile.version + 1, entries:[...entries.filter(item=>item.kind !== kind),{kind,label:LABELS[kind],value:validated,source,updatedAt:now}] };
}

export function publicProfile(id,profile) {
  return {id,name:profile.name,key:profile.key,version:profile.version,blocked:profile.blocked===true,entries:profile.entries.map(entry=>({...entry}))};
}

export function profilePrompt(profile) {
  if (profile?.blocked || !profile?.entries?.length) return '';
  // The values have been validated against closed vocabularies and a restricted alias grammar.
  return JSON.stringify(profile.entries.map(({label,value}) => ({label,value})));
}

const clamp = (v,min,max) => Math.min(max,Math.max(min,v));
export function currentMood(saved,now,cooldownSeconds=60) {
  const updatedAt = safeTime(saved?.updatedAt);
  const energy = clamp(Number.isFinite(saved?.energy) ? saved.energy : 100,0,100);
  const mood = clamp(Number.isFinite(saved?.mood) ? saved.mood : 0,-100,100);
  const elapsed = updatedAt === null ? 0 : Math.max(0,now-updatedAt);
  // Existing cooldown determines the bounded recovery interval; never changes reply limits.
  const recoverySeconds = clamp(Number(cooldownSeconds) || 30,30,120);
  const recoveredEnergy = Math.min(100, energy + elapsed/(recoverySeconds*1000));
  const drift = elapsed/(5*60*1000);
  const restedMood = Math.sign(mood)*Math.max(0,Math.abs(mood)-drift);
  const label = recoveredEnergy < 25 ? '疲惫' : restedMood >= 15 ? '开心' : restedMood <= -15 ? '低落' : '平静';
  return {label,energy:Math.round(recoveredEnergy),mood:Math.round(restedMood) || 0,updatedAt:updatedAt ?? null};
}

export function afterReplyMood(saved,now,cooldownSeconds,score,kind,fresh,signal) {
  const state = currentMood(saved,now,cooldownSeconds);
  const spent = kind === 'ordinary' ? 3 : kind === 'followup' ? 5 : 6;
  const change = !fresh ? 0 : signal ? (signal.delta > 0 ? 4 : -5) : score >= 70 ? 3 : score < 40 ? -3 : kind === 'ordinary' ? 0 : 1;
  return {energy:clamp(state.energy-spent,0,100),mood:clamp(state.mood+change,-100,100),updatedAt:now};
}

export function moodStyle(state) {
  if (state.label === '疲惫') return '虚构角色此刻精力较低；回复更简短、安静，不主动拉长话题；不声称真实疲惫、生理状态或生活经历。';
  if (state.label === '开心') return '虚构角色此刻偏开心；可多一点轻松、活泼的语气，仍遵守人设与接话对象的关系分寸。';
  if (state.label === '低落') return '虚构角色此刻略安静；语气克制柔和，不把负面情绪转嫁给群友，不报复或抱怨。';
  return '虚构角色此刻心情平静，按正常人设回应。';
}
