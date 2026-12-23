import path from 'node:path';
import os from 'node:os';
import Schema from '@deepseek-ai/schemastery';
import { CONFIG_DEFAULTS, normalizeConfig } from './lib/defaults.js';
import { BotRuntime } from './lib/core.js';
import { DshModelAdapter } from './lib/llm.js';
import { MemoryStorage } from './lib/storage.js';
import { validateConfig, validateTokenInput, ValidationError } from './lib/validation.js';
import { PersonaInputError } from './lib/persona.js';

export const name = 'dsh-deepdeep-bot';
export const inject = [];

export const Config = Schema.object({
  botQQ: Schema.string().default(CONFIG_DEFAULTS.botQQ).volatile(),
  gatewayUrl: Schema.string().default(CONFIG_DEFAULTS.gatewayUrl).volatile(),
  activeGroups: Schema.array(Schema.string()).default([]).volatile(),
  botNames: Schema.array(Schema.string()).default([]).volatile(),
  persona: Schema.string().default('').volatile(),
  personaProfileEnabled: Schema.boolean().default(false).volatile(),
  personaValues: Schema.string().default('').volatile(),
  personaStyle: Schema.string().default('').volatile(),
  personaBehavior: Schema.string().default('').volatile(),
  personaExamples: Schema.string().default('').volatile(),
  roleMemoryEnabled: Schema.boolean().default(false).volatile(),
  roleCanon: Schema.string().default('').volatile(),
  probabilityPercent: Schema.number().default(CONFIG_DEFAULTS.probabilityPercent).volatile(),
  cooldownSeconds: Schema.number().default(CONFIG_DEFAULTS.cooldownSeconds).volatile(),
  hourlyLimit: Schema.number().default(CONFIG_DEFAULTS.hourlyLimit).volatile(),
  ordinaryAttemptLimit: Schema.number().default(CONFIG_DEFAULTS.ordinaryAttemptLimit).volatile(),
  affectionEnabled: Schema.boolean().default(CONFIG_DEFAULTS.affectionEnabled).volatile(),
  personalMemoryEnabled: Schema.boolean().default(CONFIG_DEFAULTS.personalMemoryEnabled).volatile(),
  moodEnabled: Schema.boolean().default(CONFIG_DEFAULTS.moodEnabled).volatile(),
  chatWindowSeconds: Schema.number().default(CONFIG_DEFAULTS.chatWindowSeconds).volatile(),
  chatMaxReplies: Schema.number().default(CONFIG_DEFAULTS.chatMaxReplies).volatile(),
  modelProvider: Schema.string().default(CONFIG_DEFAULTS.modelProvider).volatile(),
  modelId: Schema.string().default(CONFIG_DEFAULTS.modelId).volatile(),
  visionEnabled: Schema.boolean().default(false).volatile(),
  visionModelProvider: Schema.string().default('').volatile(),
  visionModelId: Schema.string().default('').volatile(),
});

const ROUTE = '/__dsh_deepdeep_bot/rpc';
// Existing tokens and group memory stay readable under the original internal names.
const CREDENTIAL_KEY = 'qq-group-bot/onebot-token';
const DATA_DIR = 'qq-group-bot-data';

class RpcError extends Error {
  constructor(code, message, extra = {}) {
    super(message);
    this.code = code;
    this.extra = extra;
  }
}

function profileDirectory(ctx) {
  const profile = ctx.get?.('profileContext');
  if (typeof profile?.dir === 'string' && profile.dir.trim()) return profile.dir;
  const editor = ctx.get?.('configEditor');
  if (typeof editor?.documentPath === 'string' && editor.documentPath.trim()) return path.dirname(editor.documentPath);
  if (process.env.DSH_PROFILE_DIR) return process.env.DSH_PROFILE_DIR;
  return path.join(os.homedir(), '.dsh', DATA_DIR);
}

function readConfig(config) {
  const read = (key) => {
    const field = config?.[key];
    const value = field && typeof field.get === 'function' ? field.get() : field;
    return value === undefined ? CONFIG_DEFAULTS[key] : value;
  };
  return normalizeConfig({
    botQQ: read('botQQ'),
    gatewayUrl: read('gatewayUrl'),
    activeGroups: read('activeGroups'),
    botNames: read('botNames'),
    persona: read('persona'),
    personaProfileEnabled: read('personaProfileEnabled'),
    personaValues: read('personaValues'),
    personaStyle: read('personaStyle'),
    personaBehavior: read('personaBehavior'),
    personaExamples: read('personaExamples'),
    roleMemoryEnabled: read('roleMemoryEnabled'),
    roleCanon: read('roleCanon'),
    probabilityPercent: read('probabilityPercent'),
    cooldownSeconds: read('cooldownSeconds'),
    hourlyLimit: read('hourlyLimit'),
    ordinaryAttemptLimit: read('ordinaryAttemptLimit'),
    affectionEnabled: read('affectionEnabled'),
    personalMemoryEnabled: read('personalMemoryEnabled'),
    moodEnabled: read('moodEnabled'),
    chatWindowSeconds: read('chatWindowSeconds'),
    chatMaxReplies: read('chatMaxReplies'),
    modelProvider: read('modelProvider'),
    modelId: read('modelId'),
    visionEnabled: read('visionEnabled'),
    visionModelProvider: read('visionModelProvider'),
    visionModelId: read('visionModelId'),
  });
}

function publicError(error) {
  if (error instanceof ValidationError || error instanceof PersonaInputError) return { code: 'VALIDATION', field: error.field, message: error.message };
  if (error instanceof RpcError) return { code: error.code, message: error.message, ...error.extra };
  return { code: 'ERROR', message: error?.message ? String(error.message).slice(0, 800) : '操作失败，请稍后重试' };
}

export function apply(ctx, config) {
  const dataDir = path.join(profileDirectory(ctx), DATA_DIR);
  const storage = new MemoryStorage(dataDir);
  const model = new DshModelAdapter(ctx);
  const runtime = new BotRuntime({ storage, model, config: readConfig(config), token: '' });

  const credentials = () => ctx.get?.('credentials');
  const editor = () => ctx.get?.('configEditor');

  async function readStoredToken() {
    const service = credentials();
    if (!service) return '';
    const record = await service.readRecord(CREDENTIAL_KEY);
    return record?.kind === 'grant' && typeof record.payload?.token === 'string' ? record.payload.token : '';
  }

  const ready = readStoredToken().then((token) => { runtime.token = token; }).catch((error) => { runtime.token = ''; runtime.lastError = { kind: 'credentials', code: 'CREDENTIAL_READ', message: `无法读取访问令牌：${error.message}`, at: Date.now() }; });

  async function saveConfig(payload) {
    await ready;
    if (!payload || typeof payload !== 'object') throw new RpcError('VALIDATION', '缺少保存内容');
    const before = readConfig(config);
    const tokenInput = validateTokenInput(payload.accessToken);
    const clearToken = payload.clearToken === true;
    if (clearToken && tokenInput) throw new ValidationError('accessToken', '不能同时填写新令牌并选择清除已保存令牌');
    const existingToken = runtime.token;
    const nextToken = tokenInput || (clearToken ? '' : existingToken);
    const tokenChanged = nextToken !== existingToken;
    const next = validateConfig(payload.config ?? payload, before, { token: nextToken, tokenConfigured: Boolean(existingToken), clearToken });
    const accountChanged = before.botQQ !== next.botQQ;
    const removed = accountChanged ? [] : before.activeGroups.filter((id) => !next.activeGroups.includes(id));
    if (removed.length > 0 && payload.confirmPurge !== true) {
      throw new RpcError('CONFIRM_PURGE', `移出 ${removed.length} 个活跃群会立即停止处理并永久删除这些群的原文、摘要、好感度、个人记忆、角色事件和情绪状态，请确认后保存`, { groups: removed });
    }
    const credentialService = credentials();
    const configEditor = editor();
    const entry = ctx.fiber?.entry;
    if (!configEditor || !entry) throw new RpcError('EDITOR_UNAVAILABLE', '当前 DSH 配置环境无法保存插件设置（缺少配置编辑器或入口）');
    if (tokenChanged && !credentialService) throw new ValidationError('accessToken', '当前 DSH 凭据服务不可用，无法保存或清除访问令牌');
    const previousRecord = tokenChanged ? await credentialService.readRecord(CREDENTIAL_KEY) : null;
    if (tokenChanged) {
      try {
        if (nextToken) {
          await credentialService.modifyRecord(CREDENTIAL_KEY, async () => ({ kind: 'grant', payload: { version: 1, token: nextToken } }));
        } else {
          await credentialService.deleteRecord(CREDENTIAL_KEY);
        }
      } catch (error) {
        throw new RpcError('CREDENTIAL_SAVE', `访问令牌保存失败，配置未保存：${error.message}`);
      }
    }
    try {
      await configEditor.edit(entry, (current) => ({
        ...current,
        botQQ: next.botQQ,
        gatewayUrl: next.gatewayUrl,
        activeGroups: next.activeGroups,
        botNames: next.botNames,
        persona: next.persona,
        personaProfileEnabled: next.personaProfileEnabled,
        personaValues: next.personaValues,
        personaStyle: next.personaStyle,
        personaBehavior: next.personaBehavior,
        personaExamples: next.personaExamples,
        roleMemoryEnabled: next.roleMemoryEnabled,
        roleCanon: next.roleCanon,
        probabilityPercent: next.probabilityPercent,
        cooldownSeconds: next.cooldownSeconds,
        hourlyLimit: next.hourlyLimit,
        ordinaryAttemptLimit: next.ordinaryAttemptLimit,
        affectionEnabled: next.affectionEnabled,
        personalMemoryEnabled: next.personalMemoryEnabled,
        moodEnabled: next.moodEnabled,
        chatWindowSeconds: next.chatWindowSeconds,
        chatMaxReplies: next.chatMaxReplies,
        modelProvider: next.modelProvider,
        modelId: next.modelId,
        visionEnabled: next.visionEnabled,
        visionModelProvider: next.visionModelProvider,
        visionModelId: next.visionModelId,
      }));
    } catch (error) {
      let rollbackNote = '';
      if (tokenChanged) {
        try {
          if (previousRecord) await credentialService.modifyRecord(CREDENTIAL_KEY, async () => previousRecord);
          else await credentialService.deleteRecord(CREDENTIAL_KEY);
        } catch (rollbackError) {
          rollbackNote = `；令牌回滚也失败：${rollbackError.message}`;
        }
      }
      throw new RpcError('SAVE_FAILED', `配置保存失败，草稿未提交：${error.message}${rollbackNote}`);
    }
    runtime.applyConfig(next, { token: nextToken, tokenChanged });
    await runtime.refreshModelLabel();
    return runtime.snapshot();
  }

  async function dispatch(action, payload = {}) {
    await ready;
    switch (action) {
      case 'getState':
        await runtime.refreshModelLabel();
        return runtime.snapshot();
      case 'save':
        return saveConfig(payload);
      case 'start': {
        const result = await runtime.start();
        return result;
      }
      case 'stop':
        return runtime.stop();
      case 'dismissError':
        return runtime.dismissError();
      case 'listGroups': {
        if (!runtime.config.botQQ) throw new RpcError('NOT_CONFIGURED', '请先保存机器人 QQ 号、网关地址和人设，再读取已加入的群');
        const groups = await runtime.fetchJoinedGroups();
        return { groups, state: runtime.snapshot() };
      }
      case 'distillPersona':
        return runtime.personaAdmin.distill(payload);
      case 'trialPersona':
        return runtime.personaAdmin.trial(payload);
      case 'memoryDetail': {
        await runtime.refreshModelLabel();
        const detail = runtime.memoryDetail(String(payload.groupId ?? ''));
        if (!detail) throw new RpcError('NOT_FOUND', '该群当前没有保存的记忆');
        return { ...detail, state: runtime.snapshot() };
      }
      case 'affectionDetail':
        return runtime.affectionDetail(payload);
      case 'setAffection':
        return runtime.setAffection(payload);
      case 'personalMemoryDetail':
        return runtime.personalMemoryDetail(payload);
      case 'setPersonalMemory':
        return runtime.setPersonalMemory(payload);
      case 'clearPersonalMemory':
        return runtime.clearPersonalMemory(payload);
      case 'roleMemoryDetail':
        return runtime.roleMemoryDetail(payload);
      case 'setRoleMemory':
        return runtime.setRoleMemory(payload);
      case 'clearRoleMemory':
        return runtime.clearRoleMemory(payload);
      case 'clearGroupMemory':
        return runtime.clearGroupMemory(String(payload.groupId ?? ''));
      case 'clearAllMemory':
        return runtime.clearAllMemory();
      default:
        throw new RpcError('UNKNOWN_ACTION', '未知的机器人面板操作');
    }
  }

  async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    if (req.method !== 'POST') {
      res.statusCode = 405;
      res.end(JSON.stringify({ ok: false, error: { code: 'METHOD', message: '只接受 POST 请求' } }));
      return;
    }
    let total = 0;
    const chunks = [];
    let tooLarge = false;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > 1024 * 1024) { tooLarge = true; return; }
      chunks.push(chunk);
    });
    req.on('error', () => { if (!res.writableEnded) { res.statusCode = 400; res.end(JSON.stringify({ ok: false, error: { code: 'REQUEST', message: '读取请求失败' } })); } });
    req.on('end', async () => {
      if (res.writableEnded) return;
      if (tooLarge) {
        res.statusCode = 413;
        res.end(JSON.stringify({ ok: false, error: { code: 'TOO_LARGE', message: '请求内容过大' } }));
        return;
      }
      try {
        let input;
        try { input = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); }
        catch { throw new RpcError('BAD_JSON', '请求格式不正确'); }
        const data = await dispatch(String(input.action ?? ''), input.payload ?? {});
        res.statusCode = 200;
        res.end(JSON.stringify({ ok: true, data }));
      } catch (error) {
        res.statusCode = 200;
        res.end(JSON.stringify({ ok: false, error: publicError(error) }));
      }
    });
  }

  ctx.effect(() => () => runtime.dispose());
  ctx.inject(['webServer'], (webCtx) => {
    webCtx.effect(() => webCtx.webServer.register({ kind: 'exact', path: ROUTE, handler, auth: 'required' }));
  });
}
