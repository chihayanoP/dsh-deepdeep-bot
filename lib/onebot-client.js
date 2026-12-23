import { EventEmitter } from 'node:events';
import WebSocket from 'ws';

export class OneBotError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'OneBotError';
    this.code = code;
  }
}

function closeReason(reason,token) {
  let detail=String(reason?.toString?.() ?? '').replace(/[\u0000-\u001f\u007f]/g,' ').slice(0,300);
  // Close reason is untrusted network content and may contain authentication data.
  if (token) detail=detail.split(token).join('[已隐藏]');
  detail=detail.replace(/https?:\/\/[^\s]+|wss?:\/\/[^\s]+/gi,'[地址已隐藏]')
    .replace(/(?:Bearer|token|authorization|access[_ -]?token|令牌)\s*[:=]?\s*[A-Za-z0-9._~+\/=:-]+/gi,'[凭据已隐藏]')
    .replace(/[A-Za-z0-9._~+\/=-]{18,}/g,'[已隐藏]');
  return detail.slice(0,100).trim();
}

export class OneBotClient extends EventEmitter {
  constructor({ url, token = '', WebSocketImpl = WebSocket, requestTimeoutMs = 15000, handshakeTimeoutMs = 15000 }) {
    super();
    this.url = url;
    this.token = token;
    this.WebSocketImpl = WebSocketImpl;
    this.requestTimeoutMs = requestTimeoutMs;
    this.handshakeTimeoutMs = handshakeTimeoutMs;
    this.socket = null;
    this.pending = new Map();
    this.counter = 0;
    this.intentionalClose = false;
    this.ready = false;
  }

  async connectAndLogin(expectedQQ) {
    this.intentionalClose = false;
    const headers = this.token ? { Authorization: `Bearer ${this.token}` } : {};
    let socket;
    try {
      socket = new this.WebSocketImpl(this.url, { headers, handshakeTimeout: this.handshakeTimeoutMs, maxPayload: 8 * 1024 * 1024 });
    } catch (error) {
      throw new OneBotError('CONNECT', `无法创建 OneBot 连接：${error.message}`);
    }
    this.socket = socket;
    socket.on('message', (data, isBinary) => this.#onMessage(data, isBinary));
    socket.on('close', (code, reason) => this.#onClose(socket, code, reason));
    socket.on('error', (error) => {
      if (this.socket === socket) this.lastSocketError = error;
    });

    await new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new OneBotError('TIMEOUT', '连接 NapCat 超时，请确认网关已启动且地址正确'));
      }, this.handshakeTimeoutMs);
      const cleanup = () => {
        clearTimeout(timer);
        socket.off('open', onOpen);
        socket.off('error', onError);
        socket.off('close', onClose);
      };
      const onOpen = () => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve();
      };
      const onError = (error) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new OneBotError('CONNECT', `无法连接 NapCat：${error?.message || '连接失败'}`));
      };
      const onClose = (code, reason) => {
        if (settled) return;
        settled = true;
        cleanup();
        const detail = closeReason(reason,this.token);
        reject(new OneBotError('CONNECT', `NapCat 在连接完成前关闭了连接（${code}${detail ? `，${detail}` : ''}）`));
      };
      socket.once('open', onOpen);
      socket.once('error', onError);
      socket.once('close', onClose);
    });

    try {
      const info = await this.request('get_login_info', {});
      const actual = String(info?.user_id ?? '');
      if (!actual || actual !== String(expectedQQ)) {
        throw new OneBotError('SELF_MISMATCH', `机器人账号不一致：面板设置的是 ${expectedQQ}，但 NapCat 当前登录的是 ${actual || '未知账号'}`);
      }
      const status = await this.request('get_status', {});
      if (status && status.online === false) throw new OneBotError('OFFLINE', 'NapCat 当前登录的 QQ 账号不在线');
      this.ready = true;
      this.lastSocketError = undefined;
      return { userId: actual, nickname: typeof info.nickname === 'string' ? info.nickname : '' };
    } catch (error) {
      this.close();
      throw error instanceof OneBotError ? error : new OneBotError('LOGIN', `NapCat 鉴权或登录状态检查失败：${error.message}`);
    }
  }

  #onMessage(data, isBinary) {
    if (isBinary) return;
    let frame;
    try {
      frame = JSON.parse(typeof data === 'string' ? data : data.toString('utf8'));
    } catch {
      return;
    }
    if (!frame || typeof frame !== 'object') return;
    if (typeof frame.echo === 'string' && this.pending.has(frame.echo)) {
      const entry = this.pending.get(frame.echo);
      this.pending.delete(frame.echo);
      clearTimeout(entry.timer);
      entry.cleanup?.();
      if (frame.status === 'failed' || (typeof frame.retcode === 'number' && frame.retcode !== 0)) {
        const detail = frame.message || frame.wording || `错误码 ${frame.retcode ?? '未知'}`;
        entry.reject(new OneBotError('ACTION_FAILED', `NapCat 拒绝了 ${entry.action}：${detail}`));
      } else {
        entry.resolve(frame.data);
      }
      return;
    }
    if (typeof frame.post_type === 'string') this.emit('event', frame);
  }

  #onClose(socket, code, reason) {
    if (this.socket !== socket) return;
    this.ready = false;
    const expected = this.intentionalClose;
    const detail=closeReason(reason,this.token);
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer);
      entry.cleanup?.();
      entry.reject(new OneBotError('DISCONNECTED', `NapCat 连接在等待 ${entry.action} 结果时断开（关闭码 ${code}${detail ? `，${detail}` : ''}）`));
    }
    this.pending.clear();
    this.emit('close', { code, reason: detail, expected });
  }

  request(action, params = {}, {signal,timeoutMs=this.requestTimeoutMs} = {}) {
    const socket = this.socket;
    if (signal?.aborted) return Promise.reject(new OneBotError('ABORTED','请求已取消'));
    if (!socket || socket.readyState !== 1) return Promise.reject(new OneBotError('DISCONNECTED', '尚未连接到 NapCat'));
    const echo = `dsh-deepdeep-bot-${++this.counter}`;
    return new Promise((resolve, reject) => {
      const cleanup=()=>signal?.removeEventListener('abort',abort);
      const discard=()=>{clearTimeout(timer);this.pending.delete(echo);cleanup();};
      const abort=()=>{discard();reject(new OneBotError('ABORTED','请求已取消'));};
      const timer=setTimeout(()=>{discard();reject(new OneBotError('TIMEOUT',`等待 NapCat 响应超时：${action}`));},timeoutMs);
      this.pending.set(echo,{resolve,reject,timer,action,cleanup});
      signal?.addEventListener('abort',abort,{once:true});
      try { socket.send(JSON.stringify({action,params,echo})); }
      catch(error) { discard();reject(new OneBotError('SEND_FAILED',`无法把请求发送给 NapCat：${error.message}`)); }
    });
  }

  async getImage(fileId,{signal}={}) {
    if (!this.ready || typeof fileId!=='string' || !/^[A-Za-z0-9_-]{1,200}(?:\.(?:jpg|jpeg|png|gif|webp))?$/i.test(fileId)) throw new OneBotError('IMAGE_INVALID','图片标识无效或连接未就绪');
    return this.request('get_image',{file:fileId},{signal,timeoutMs:5000});
  }

  async sendGroupText(groupId, text) {
    if (!this.ready) throw new OneBotError('DISCONNECTED', '与 NapCat 的连接尚未就绪');
    return this.request('send_group_msg', {
      group_id: Number(groupId),
      message: [{ type: 'text', data: { text } }],
    });
  }

  async getGroupList() {
    const list = await this.request('get_group_list', {});
    if (!Array.isArray(list)) throw new OneBotError('PROTOCOL', 'NapCat 返回的群列表格式不正确');
    return list.filter((item) => item && item.group_id !== undefined).map((item) => ({
      groupId: String(item.group_id),
      groupName: typeof item.group_name === 'string' ? item.group_name : '',
      memberCount: Number.isFinite(Number(item.member_count)) ? Number(item.member_count) : null,
      maxMemberCount: Number.isFinite(Number(item.max_member_count)) ? Number(item.max_member_count) : null,
    }));
  }

  close() {
    this.intentionalClose = true;
    this.ready = false;
    const socket = this.socket;
    if (!socket) return;
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer);
      entry.cleanup?.();
      entry.reject(new OneBotError('DISCONNECTED', '连接已被主动关闭'));
    }
    this.pending.clear();
    try {
      if (socket.readyState === 0) socket.terminate?.();
      else if (socket.readyState === 1) socket.close(1000, 'client stopped');
      else if (socket.readyState === 2) socket.terminate?.();
    } catch {
      try { socket.terminate?.(); } catch {}
    }
  }
}
