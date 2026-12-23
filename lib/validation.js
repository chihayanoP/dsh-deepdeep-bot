import { CONFIG_DEFAULTS, isPlainObject } from './defaults.js';
import { validatePersonaProfile } from './persona.js';
import { roleCanonText, ROLE_CANON_MAX } from './role-memory.js';

const QQ_RE = /^[1-9]\d{4,11}$/;
const GROUP_RE = /^[1-9]\d{4,14}$/;
export const MAX_PERSONA_CHARS = 4000;
export const MAX_GROUPS = 500;
export const MAX_NAMES = 20;

export class ValidationError extends Error {
  constructor(field, message) {
    super(message);
    this.name = 'ValidationError';
    this.field = field;
  }
}

export function isLoopbackGateway(url) {
  return url.protocol === 'ws:' && ['127.0.0.1', 'localhost', '[::1]', '::1'].includes(url.hostname);
}

export function validateGatewayUrl(value, token = '') {
  if (typeof value !== 'string' || value.trim() === '') throw new ValidationError('gatewayUrl', '请填写 OneBot WebSocket 地址');
  let url;
  try {
    url = new URL(value.trim());
  } catch {
    throw new ValidationError('gatewayUrl', 'OneBot 地址格式不正确，例如 ws://127.0.0.1:3001');
  }
  if (url.protocol !== 'ws:' && url.protocol !== 'wss:') throw new ValidationError('gatewayUrl', 'OneBot 地址只支持 ws:// 或 wss://');
  if (!url.hostname) throw new ValidationError('gatewayUrl', 'OneBot 地址缺少主机名');
  if (url.username || url.password) throw new ValidationError('gatewayUrl', '请不要把账号或令牌写进网关地址，令牌应填写在单独的输入框');
  const loopback = isLoopbackGateway(url);
  if (!loopback && !token) throw new ValidationError('accessToken', '连接非本机地址或使用 wss:// 时必须填写访问令牌');
  return url.toString().replace(/\/$/, '');
}

export function normalizeName(raw) {
  return typeof raw === 'string' ? raw.trim().replace(/\s+/g, ' ') : '';
}

export function validateConfig(input, existing, { token = '', tokenConfigured = false, clearToken = false } = {}) {
  if (!isPlainObject(input)) throw new ValidationError('form', '配置内容格式不正确');
  const botQQ = String(input.botQQ ?? '').trim();
  if (!QQ_RE.test(botQQ)) throw new ValidationError('botQQ', '机器人 QQ 号应为 5～12 位数字，且不能以 0 开头');

  const gatewayUrl = validateGatewayUrl(String(input.gatewayUrl ?? ''), token);

  if (!Array.isArray(input.activeGroups)) throw new ValidationError('activeGroups', '活跃群列表格式不正确');
  const activeGroups = [];
  for (const raw of input.activeGroups) {
    const id = String(raw).trim();
    if (!GROUP_RE.test(id)) throw new ValidationError('activeGroups', `群号“${id}”格式不正确，应为 5～15 位数字`);
    if (!activeGroups.includes(id)) activeGroups.push(id);
  }
  if (activeGroups.length > MAX_GROUPS) throw new ValidationError('activeGroups', `活跃群最多保存 ${MAX_GROUPS} 个`);

  if (!Array.isArray(input.botNames)) throw new ValidationError('botNames', '机器人名字列表格式不正确');
  const botNames = [];
  for (const raw of input.botNames) {
    const name = normalizeName(raw);
    if (name === '') continue;
    if ([...name].length < 2) throw new ValidationError('botNames', `机器人名字“${name}”太短，每个名字至少需要 2 个字符`);
    if ([...name].length > 24) throw new ValidationError('botNames', `机器人名字“${name}”太长，最多 24 个字符`);
    if (/[\r\n\t]/.test(raw)) throw new ValidationError('botNames', '机器人名字不能包含换行或制表符');
    if (!botNames.some((item) => item.toLocaleLowerCase() === name.toLocaleLowerCase())) botNames.push(name);
  }
  if (botNames.length === 0) throw new ValidationError('botNames', '请至少设置一个机器人主名字');
  if (botNames.length > MAX_NAMES) throw new ValidationError('botNames', `机器人名字和别名合计最多 ${MAX_NAMES} 个`);

  const persona = typeof input.persona === 'string' ? input.persona.trim() : '';
  if (persona === '') throw new ValidationError('persona', '请填写机器人人设，描述身份、语气、说话习惯和禁忌');
  if ([...persona].length > MAX_PERSONA_CHARS) throw new ValidationError('persona', `人设最多 ${MAX_PERSONA_CHARS} 个字符`);

  const personaProfileEnabled = input.personaProfileEnabled === undefined ? (existing?.personaProfileEnabled ?? false) : input.personaProfileEnabled;
  if (typeof personaProfileEnabled !== 'boolean') throw new ValidationError('personaProfileEnabled', '补充人格开关格式不正确');
  let personaProfile;
  try { personaProfile = validatePersonaProfile(input, existing, { requireContent: personaProfileEnabled }); }
  catch (error) { throw new ValidationError(error.field || 'personaProfileEnabled', error.message); }
  const roleMemoryEnabled = input.roleMemoryEnabled === undefined ? (existing?.roleMemoryEnabled ?? false) : input.roleMemoryEnabled;
  if (typeof roleMemoryEnabled !== 'boolean') throw new ValidationError('roleMemoryEnabled','角色记忆开关格式不正确');
  const roleCanon = roleCanonText(input.roleCanon === undefined ? (existing?.roleCanon ?? '') : input.roleCanon);
  if (roleCanon === null) throw new ValidationError('roleCanon',`角色虚构设定最多 ${ROLE_CANON_MAX} 字符`);

  const probabilityPercent = Number(input.probabilityPercent);
  if (!Number.isInteger(probabilityPercent) || probabilityPercent < 0 || probabilityPercent > 100) throw new ValidationError('probabilityPercent', '普通消息接话概率应为 0～100 的整数（百分比）');
  const cooldownSeconds = Number(input.cooldownSeconds);
  if (!Number.isInteger(cooldownSeconds) || cooldownSeconds < 0 || cooldownSeconds > 86400) throw new ValidationError('cooldownSeconds', '回复冷却应为 0～86400 的整数秒');
  const hourlyLimit = Number(input.hourlyLimit);
  if (!Number.isInteger(hourlyLimit) || hourlyLimit < 0 || hourlyLimit > 1000) throw new ValidationError('hourlyLimit', '每小时普通插话上限应为 0～1000 的整数');
  const parseInteger = (raw, fallback) => {
    if (raw === undefined) return fallback;
    if (raw === null || (typeof raw === 'string' && raw.trim() === '')) return NaN;
    return Number(raw);
  };
  const ordinaryAttemptLimit = parseInteger(input.ordinaryAttemptLimit, CONFIG_DEFAULTS.ordinaryAttemptLimit);
  if (!Number.isInteger(ordinaryAttemptLimit) || ordinaryAttemptLimit < 0 || ordinaryAttemptLimit > 1000) throw new ValidationError('ordinaryAttemptLimit', '每小时普通生成尝试上限应为 0～1000 的整数（0 表示不限）');
  const chatWindowSeconds = parseInteger(input.chatWindowSeconds, CONFIG_DEFAULTS.chatWindowSeconds);
  if (!Number.isInteger(chatWindowSeconds) || chatWindowSeconds < 0 || chatWindowSeconds > 3600) throw new ValidationError('chatWindowSeconds', '点名后续聊时长应为 0～3600 的整数秒（0 表示关闭）');
  const chatMaxReplies = parseInteger(input.chatMaxReplies, CONFIG_DEFAULTS.chatMaxReplies);
  if (!Number.isInteger(chatMaxReplies) || chatMaxReplies < 0 || chatMaxReplies > 50) throw new ValidationError('chatMaxReplies', '每次叫醒最多续聊条数应为 0～50 的整数（0 表示关闭）');

  const affectionEnabled = input.affectionEnabled === undefined ? (existing?.affectionEnabled ?? CONFIG_DEFAULTS.affectionEnabled) : input.affectionEnabled;
  if (typeof affectionEnabled !== 'boolean') throw new ValidationError('affectionEnabled', '好感度开关格式不正确');
  const personalMemoryEnabled = input.personalMemoryEnabled === undefined ? (existing?.personalMemoryEnabled ?? CONFIG_DEFAULTS.personalMemoryEnabled) : input.personalMemoryEnabled;
  if (typeof personalMemoryEnabled !== 'boolean') throw new ValidationError('personalMemoryEnabled','个人记忆开关格式不正确');
  const moodEnabled = input.moodEnabled === undefined ? (existing?.moodEnabled ?? CONFIG_DEFAULTS.moodEnabled) : input.moodEnabled;
  if (typeof moodEnabled !== 'boolean') throw new ValidationError('moodEnabled','情绪开关格式不正确');

  const modelProvider = input.modelProvider === undefined || input.modelProvider === null ? '' : typeof input.modelProvider === 'string' ? input.modelProvider.trim() : null;
  if (modelProvider === null) throw new ValidationError('modelProvider', '模型提供方格式不正确');
  if (modelProvider.length > 128) throw new ValidationError('modelProvider', '模型提供方名称过长（最多 128 个字符）');
  if (/[\u0000-\u001f\u007f]/.test(modelProvider)) throw new ValidationError('modelProvider', '模型提供方名称不能包含控制字符');
  const modelId = input.modelId === undefined || input.modelId === null ? '' : typeof input.modelId === 'string' ? input.modelId.trim() : null;
  if (modelId === null) throw new ValidationError('modelId', '模型 ID 格式不正确');
  if (modelId.length > 256) throw new ValidationError('modelId', '模型 ID 过长（最多 256 个字符）');
  if (/[\u0000-\u001f\u007f]/.test(modelId)) throw new ValidationError('modelId', '模型 ID 不能包含控制字符');
  if (Boolean(modelProvider) !== Boolean(modelId)) {
    throw new ValidationError(modelProvider ? 'modelId' : 'modelProvider', '请选择完整的模型（提供方和模型 ID），或两者都留空以跟随 DSH 默认模型');
  }

  const visionEnabled = input.visionEnabled === undefined ? (existing?.visionEnabled ?? false) : input.visionEnabled;
  if (typeof visionEnabled !== 'boolean') throw new ValidationError('visionEnabled', '图片理解开关格式不正确');
  const visionField=(key,max)=>{
    const value=input[key]===undefined ? (existing?.[key] ?? '') : input[key];
    if (typeof value!=='string' || value.length>max || /[\u0000-\u001f\u007f]/.test(value)) throw new ValidationError(key,'视觉模型配置格式不正确');
    return value.trim();
  };
  const visionModelProvider=visionField('visionModelProvider',128);
  const visionModelId=visionField('visionModelId',256);
  if (Boolean(visionModelProvider)!==Boolean(visionModelId) || (visionEnabled && !visionModelId)) throw new ValidationError('visionModelId','开启图片理解前请完整选择专用视觉模型');

  return { botQQ, gatewayUrl, activeGroups, botNames, persona, personaProfileEnabled, ...personaProfile, roleMemoryEnabled, roleCanon, probabilityPercent, cooldownSeconds, hourlyLimit, ordinaryAttemptLimit, affectionEnabled, personalMemoryEnabled, moodEnabled, chatWindowSeconds, chatMaxReplies, modelProvider, modelId, visionEnabled, visionModelProvider, visionModelId };
}

export function validateTokenInput(token) {
  if (token === undefined || token === null || token === '') return '';
  if (typeof token !== 'string') throw new ValidationError('accessToken', '访问令牌格式不正确');
  const trimmed = token.trim();
  if (trimmed.length > 4096) throw new ValidationError('accessToken', '访问令牌过长');
  if (/[\r\n]/.test(trimmed)) throw new ValidationError('accessToken', '访问令牌不能包含换行');
  return trimmed;
}

export function emptyConfig() {
  return { ...CONFIG_DEFAULTS, activeGroups: [], botNames: [] };
}
