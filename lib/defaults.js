import { normalizePersonaProfile } from './persona.js';
import { roleCanonText } from './role-memory.js';

export const DATA_VERSION = 1;
export const RAW_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
export const RAW_MAX_MESSAGES = 200;
export const SUMMARY_RETRY_MS = 60 * 1000;
export const REPLY_MAX_CHARS = 300;
export const REPLY_TARGET_CHARS = 200;
export const CONTEXT_CHAR_BUDGET = 12000;
export const SUMMARY_MAX_CHARS = 4000;

export const CONFIG_DEFAULTS = Object.freeze({
  botQQ: '',
  gatewayUrl: 'ws://127.0.0.1:3001',
  activeGroups: [],
  botNames: [],
  persona: '',
  personaProfileEnabled: false,
  personaValues: '',
  personaStyle: '',
  personaBehavior: '',
  personaExamples: '',
  roleMemoryEnabled: false,
  roleCanon: '',
  probabilityPercent: 5,
  cooldownSeconds: 60,
  hourlyLimit: 6,
  ordinaryAttemptLimit: 0,
  affectionEnabled: true,
  personalMemoryEnabled: true,
  moodEnabled: true,
  chatWindowSeconds: 180,
  chatMaxReplies: 10,
  modelProvider: '',
  modelId: '',
  visionEnabled: false,
  visionModelProvider: '',
  visionModelId: '',
});

export const DEFAULT_GROUP_NAMES = Object.freeze([]);

export function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

export function normalizeConfig(raw = {}) {
  const value = isPlainObject(raw) ? raw : {};
  return {
    botQQ: typeof value.botQQ === 'string' ? value.botQQ.trim() : String(value.botQQ ?? '').trim(),
    gatewayUrl: typeof value.gatewayUrl === 'string' ? value.gatewayUrl.trim() : String(value.gatewayUrl ?? CONFIG_DEFAULTS.gatewayUrl).trim(),
    activeGroups: Array.isArray(value.activeGroups) ? [...value.activeGroups] : [],
    botNames: Array.isArray(value.botNames) ? [...value.botNames] : [],
    persona: typeof value.persona === 'string' ? value.persona : '',
    ...normalizePersonaProfile(value),
    roleMemoryEnabled: value.roleMemoryEnabled === true,
    roleCanon: roleCanonText(value.roleCanon) ?? '',
    probabilityPercent: value.probabilityPercent ?? CONFIG_DEFAULTS.probabilityPercent,
    cooldownSeconds: value.cooldownSeconds ?? CONFIG_DEFAULTS.cooldownSeconds,
    hourlyLimit: value.hourlyLimit ?? CONFIG_DEFAULTS.hourlyLimit,
    ordinaryAttemptLimit: value.ordinaryAttemptLimit ?? CONFIG_DEFAULTS.ordinaryAttemptLimit,
    affectionEnabled: typeof value.affectionEnabled === 'boolean' ? value.affectionEnabled : CONFIG_DEFAULTS.affectionEnabled,
    personalMemoryEnabled: typeof value.personalMemoryEnabled === 'boolean' ? value.personalMemoryEnabled : CONFIG_DEFAULTS.personalMemoryEnabled,
    moodEnabled: typeof value.moodEnabled === 'boolean' ? value.moodEnabled : CONFIG_DEFAULTS.moodEnabled,
    chatWindowSeconds: value.chatWindowSeconds ?? CONFIG_DEFAULTS.chatWindowSeconds,
    chatMaxReplies: value.chatMaxReplies ?? CONFIG_DEFAULTS.chatMaxReplies,
    modelProvider: typeof value.modelProvider === 'string' ? value.modelProvider.trim() : '',
    modelId: typeof value.modelId === 'string' ? value.modelId.trim() : '',
    visionEnabled: value.visionEnabled === true,
    visionModelProvider: typeof value.visionModelProvider === 'string' ? value.visionModelProvider.trim() : '',
    visionModelId: typeof value.visionModelId === 'string' ? value.visionModelId.trim() : '',
  };
}
