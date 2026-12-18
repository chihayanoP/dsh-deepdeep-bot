import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WebSocketServer } from 'ws';
import { MemoryStorage } from '../lib/storage.js';
import { BotRuntime } from '../lib/core.js';

export function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-deepdeep-bot-test-'));
}

export async function waitFor(predicate, { timeout = 2500, interval = 8, label = 'condition' } = {}) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    if (await predicate()) return;
    await delay(interval);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

export function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class FakeModel {
  constructor(handler) {
    this.handler = handler ?? (() => '我在呢，怎么啦？');
    this.calls = [];
    this.inspections = 0;
    this.selections = [];
    this.catalog = {
      default: { provider: 'fake-provider', model: 'fake-model', label: 'fake-provider / fake-model' },
      models: [
        { provider: 'fake-provider', providerName: 'Fake', id: 'fake-model', name: 'Fake Model' },
        { provider: 'sili', providerName: '硅基流动', id: 'Qwen/Qwen3-8B', name: 'Qwen/Qwen3-8B' },
      ],
      errors: [],
    };
  }
  async inspect(selection) {
    this.inspections += 1;
    this.selections.push(selection);
    if (selection?.provider && selection?.model) {
      return { provider: selection.provider, model: selection.model, label: `${selection.provider} / ${selection.model}`, source: 'fixed' };
    }
    return { provider: 'fake-provider', model: 'fake-model', label: 'fake-provider / fake-model', source: 'default' };
  }
  async listCatalog() {
    return this.catalog;
  }
  async generate(options) {
    this.calls.push(options);
    return await this.handler(options, this.calls.length);
  }
  replyCalls() { return this.calls.filter((call) => !call.system.includes('长期记忆整理器')); }
  summaryCalls() { return this.calls.filter((call) => call.system.includes('长期记忆整理器')); }
}

export async function createGateway({ loginQQ = '10001', token = '', groups = [], sendHandler, loginInfoHandler } = {}) {
  const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise((resolve) => wss.once('listening', resolve));
  const port = wss.address().port;
  const gateway = {
    url: `ws://127.0.0.1:${port}`,
    loginQQ: String(loginQQ),
    token,
    groups,
    actions: [],
    sent: [],
    sockets: new Set(),
    connections: 0,
    messageId: 0,
    sendHandler,
    loginInfoHandler,
    emitEvent(event) { for (const socket of this.sockets) if (socket.readyState === 1) socket.send(JSON.stringify(event)); },
    terminateClients() { for (const socket of this.sockets) socket.terminate(); },
    async stop() {
      for (const socket of this.sockets) { try { socket.terminate(); } catch {} }
      await new Promise((resolve) => wss.close(() => resolve()));
    },
  };
  wss.on('connection', (socket, request) => {
    gateway.connections += 1;
    gateway.sockets.add(socket);
    socket.on('close', () => gateway.sockets.delete(socket));
    if (token && request.headers.authorization !== `Bearer ${token}`) {
      socket.close(1008, 'unauthorized');
      return;
    }
    socket.on('message', async (raw) => {
      let frame;
      try { frame = JSON.parse(raw.toString('utf8')); } catch { return; }
      gateway.actions.push(frame);
      const respond = (data, status = 'ok', retcode = 0) => { if (socket.readyState === 1) socket.send(JSON.stringify({ status, retcode, data, echo: frame.echo })); };
      if (frame.action === 'get_login_info') {
        const info = gateway.loginInfoHandler ? await gateway.loginInfoHandler(gateway) : { user_id: Number(gateway.loginQQ), nickname: '测试小号' };
        respond(info);
      } else if (frame.action === 'get_status') {
        respond({ online: true, good: true });
      } else if (frame.action === 'get_group_list') {
        respond(gateway.groups);
      } else if (frame.action === 'send_group_msg') {
        const custom = gateway.sendHandler ? await gateway.sendHandler(frame, gateway) : undefined;
        if (custom) { respond(custom.data, custom.status ?? 'failed', custom.retcode ?? 1200); return; }
        gateway.messageId += 1;
        gateway.sent.push({ ...frame.params, seq: gateway.messageId });
        respond({ message_id: gateway.messageId });
      } else {
        respond(undefined, 'failed', 1404);
      }
    });
  });
  return gateway;
}

export function makeEvent({ loginQQ = '10001', groupId = '90001', userId = '20002', nickname = '小明', messageId, time, text = '', at = false, segments } = {}) {
  const content = segments ?? [...(at ? [{ type: 'at', data: { qq: String(loginQQ) } }] : []), ...(text ? [{ type: 'text', data: { text } }] : [])];
  return {
    post_type: 'message', message_type: 'group', sub_type: 'normal', self_id: Number(loginQQ), group_id: Number(groupId), user_id: Number(userId),
    message_id: messageId ?? Math.floor(Math.random() * 1e9), time: time ?? Math.floor(Date.now() / 1000),
    message: content, raw_message: text, sender: { user_id: Number(userId), nickname, card: nickname },
  };
}

export function runtimeConfig(gateway, overrides = {}) {
  return {
    botQQ: '10001', gatewayUrl: gateway.url, activeGroups: ['90001'], botNames: ['小深'], persona: '你是热心的群友小深，说话简短友好。',
    probabilityPercent: 0, cooldownSeconds: 60, hourlyLimit: 6, chatWindowSeconds: 180, chatMaxReplies: 10, ...overrides,
  };
}

export function createHarness(gateway, { dir = tempDir(), model = new FakeModel(), config = {}, token = '', runtimeOptions = {} } = {}) {
  let now = runtimeOptions.startNow ?? Date.UTC(2026, 11, 18, 8, 0, 0);
  const storage = new MemoryStorage(dir);
  const runtime = new BotRuntime({
    storage, model, token, config: runtimeConfig(gateway, config), now: () => now, random: runtimeOptions.random ?? (() => 0.99),
    reconnectDelays: runtimeOptions.reconnectDelays ?? [40, 60, 80], ...runtimeOptions,
  });
  return {
    dir, storage, model, runtime,
    clock: { get now() { return now; }, advance(ms) { now += ms; }, set(value) { now = value; } },
    event(options = {}) { gateway.emitEvent(makeEvent({ loginQQ: gateway.loginQQ, time: Math.floor(now / 1000), ...options })); },
    async cleanup() { runtime.dispose(); await gateway.stop(); try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} },
  };
}
