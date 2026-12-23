import fs from 'node:fs';
import path from 'node:path';
import { normalizeMembers, seedMembers } from './affection.js';
import { normalizeProfiles } from './relationships.js';
import { normalizeRoleMemory } from './role-memory.js';
import { DATA_VERSION, isPlainObject } from './defaults.js';

/**
 * Durable, plaintext plugin data. Only raw messages belonging to active groups
 * while the bot is running, their rolling summaries, and local per-member
 * interaction scores live here. Access tokens never enter this file.
 */
export class MemoryStorage {
  constructor(dataDir, { fsImpl = fs } = {}) {
    if (!dataDir) throw new Error('缺少机器人数据目录');
    this.dataDir = dataDir;
    this.fs = fsImpl;
    this.file = path.join(dataDir, 'memory.json');
    this.db = { version: DATA_VERSION, accounts: {} };
    this.fs.mkdirSync(dataDir, { recursive: true });
    if (this.fs.existsSync(this.file)) this.#load();
  }

  #load() {
    let parsed;
    try {
      parsed = JSON.parse(this.fs.readFileSync(this.file, 'utf8'));
    } catch (error) {
      throw new Error(`长期记忆文件无法读取（${this.file}）：${error.message}`);
    }
    if (!isPlainObject(parsed) || parsed.version !== DATA_VERSION || !isPlainObject(parsed.accounts)) {
      throw new Error(`长期记忆文件版本或格式不受支持：${this.file}`);
    }
    for (const [account, groups] of Object.entries(parsed.accounts)) {
      if (!isPlainObject(groups)) continue;
      for (const [gid, record] of Object.entries(groups)) {
        if (!isPlainObject(record)) continue;
        const roleMemory = normalizeRoleMemory(record.roleMemory);
        groups[gid] = {
          ...(roleMemory ? { roleMemory } : {}),
          ...(isPlainObject(record.profiles) ? { profiles: normalizeProfiles(record.profiles) } : {}),
          ...(isPlainObject(record.mood) && Number.isFinite(record.mood.energy) && Number.isFinite(record.mood.mood) && Number.isFinite(record.mood.updatedAt) && record.mood.updatedAt >= 0 ? { mood: {energy:Math.max(0,Math.min(100,record.mood.energy)), mood:Math.max(-100,Math.min(100,record.mood.mood)), updatedAt:record.mood.updatedAt} } : {}),
          ...(isPlainObject(record.members) ? { members: normalizeMembers(record.members) } : {}),
          summary: typeof record.summary === 'string' ? record.summary : '',
          summaryUpdatedAt: Number.isFinite(record.summaryUpdatedAt) ? record.summaryUpdatedAt : null,
          raw: Array.isArray(record.raw) ? record.raw.filter((item) => isPlainObject(item) && typeof item.text === 'string' && Number.isFinite(item.at)).map((item) => ({
            id: String(item.id ?? ''),
            at: item.at,
            senderId: String(item.senderId ?? ''),
            senderName: String(item.senderName ?? ''),
            text: item.text,
            self: item.self === true,
          })) : [],
        };
      }
    }
    this.db = parsed;
  }

  #save() {
    const temp = `${this.file}.tmp-${process.pid}-${Date.now()}`;
    const json = JSON.stringify(this.db);
    try {
      this.fs.writeFileSync(temp, json, { encoding: 'utf8', mode: 0o600 });
      this.fs.renameSync(temp, this.file);
    } catch (error) {
      try { if (this.fs.existsSync(temp)) this.fs.unlinkSync(temp); } catch {}
      throw new Error(`长期记忆写入失败：${error.message}`);
    }
  }

  account(accountId) {
    const id = String(accountId);
    if (!this.db.accounts[id]) this.db.accounts[id] = {};
    return this.db.accounts[id];
  }

  peek(accountId, groupId) {
    return this.db.accounts[String(accountId)]?.[String(groupId)];
  }

  ensure(accountId, groupId) {
    const groups = this.account(accountId);
    const id = String(groupId);
    if (!groups[id]) groups[id] = { summary: '', summaryUpdatedAt: null, raw: [] };
    return groups[id];
  }

  persist() {
    this.#save();
  }

  memberTable(accountId, groupId, { seed = false } = {}) {
    const record = this.peek(accountId, groupId);
    return record?.members ?? (seed ? seedMembers(record?.raw, accountId) : Object.create(null));
  }

  // A member change is committed atomically together with the raw message, without a
  // second disk write. Empty tables also mark that legacy backfill has finished.
  append(accountId, groupId, message, updateMember, updateRelationship) {
    const record = this.peek(accountId, groupId) ?? { summary: '', summaryUpdatedAt: null, raw: [] };
    const next = { ...record, raw: [...record.raw, message] };
    if (updateMember) {
      const table = { ...this.memberTable(accountId, groupId, { seed: true }) };
      // The caller identifies the one member to update; copy it before mutating.
      if (Object.hasOwn(table, updateMember.id)) table[updateMember.id] = { ...table[updateMember.id] };
      updateMember.apply(table);
      next.members = table;
    } else if (updateMember === null && !record.members) {
      // The runtime explicitly opts out for disabled events; don't backfill these later.
      next.members = Object.create(null);
    }
    if (updateRelationship) updateRelationship(next);
    this.replace(accountId, groupId, next);
    return next;
  }

  replace(accountId, groupId, next) {
    const groups = this.account(accountId);
    const id = String(groupId);
    const existed = Object.hasOwn(groups, id);
    const previous = groups[id];
    if (next === null) delete groups[id];
    else groups[id] = next;
    try { this.#save(); }
    catch (error) {
      if (existed) groups[id] = previous;
      else delete groups[id];
      throw error;
    }
  }

  setMember(accountId, groupId, memberId, updated, { seed = false } = {}) {
    const record = this.peek(accountId, groupId);
    if (!record) return false;
    const members = this.memberTable(accountId, groupId, { seed });
    if (!Object.hasOwn(members, memberId)) return false;
    this.replace(accountId, groupId, { ...record, members: { ...members, [memberId]: updated } });
    return true;
  }

  has(accountId, groupId) {
    return Boolean(this.peek(accountId, groupId));
  }

  purgeAccount(accountId) {
    const id = String(accountId);
    if (!this.db.accounts[id]) return;
    delete this.db.accounts[id];
    this.#save();
  }

  snapshot(accountId) {
    const groups = this.db.accounts[String(accountId)] ?? {};
    return Object.entries(groups).map(([groupId, record]) => ({
      groupId,
      rawCount: record.raw.length,
      oldestRawAt: record.raw[0]?.at ?? null,
      newestRawAt: record.raw.at(-1)?.at ?? null,
      summary: record.summary,
      summaryChars: [...record.summary].length,
      summaryUpdatedAt: record.summaryUpdatedAt,
    }));
  }
}
