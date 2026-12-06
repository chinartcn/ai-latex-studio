import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { PATHS } from './config.js';

/* 全局日志：跨会话、跨 widget、跨扩展共享，所有调用方都可以写入和读取。
   持久化到 data/logs.jsonl（追加写），内存中最多保留 MAX_ENTRIES 条。 */

const MAX_ENTRIES = 2000;
const MAX_MESSAGE = 8000;
const MAX_DATA = 8000;
const LEVELS = ['debug', 'info', 'warn', 'error'];

const uid = () => crypto.randomBytes(6).toString('hex');

function normalizeLevel(level) {
  const lv = String(level || 'info').trim().toLowerCase();
  return LEVELS.includes(lv) ? lv : 'info';
}

function clip(text, max) {
  const s = String(text ?? '');
  return s.length > max ? `${s.slice(0, max)}…（已截断）` : s;
}

function normalizeData(data) {
  if (data === undefined || data === null) return null;
  if (typeof data === 'string') return clip(data, MAX_DATA) || null;
  try {
    const text = JSON.stringify(data);
    if (text === undefined) return null;
    if (text.length <= MAX_DATA) return data;
    return clip(text, MAX_DATA);
  } catch {
    return clip(String(data), MAX_DATA);
  }
}

function loadRecent() {
  try {
    const text = fs.readFileSync(PATHS.logs, 'utf8');
    const lines = text.split('\n').filter(Boolean);
    const out = [];
    for (const line of lines.slice(-MAX_ENTRIES)) {
      try {
        const entry = JSON.parse(line);
        if (entry && entry.id && entry.message != null) out.push(entry);
      } catch { /* 跳过损坏行 */ }
    }
    return out;
  } catch {
    return [];
  }
}

let entries = loadRecent();
let appendedSinceCompact = 0;

function compactFile() {
  try {
    fs.mkdirSync(path.dirname(PATHS.logs), { recursive: true });
    const body = entries.map((e) => JSON.stringify(e)).join('\n');
    fs.writeFileSync(PATHS.logs, body ? `${body}\n` : '', 'utf8');
  } catch { /* 持久化失败不影响运行 */ }
}

function persist(entry) {
  try {
    fs.mkdirSync(path.dirname(PATHS.logs), { recursive: true });
    fs.appendFileSync(PATHS.logs, `${JSON.stringify(entry)}\n`, 'utf8');
  } catch {
    return;
  }
  appendedSinceCompact += 1;
  // 追加文件会持续变大；定期压缩成最近 MAX_ENTRIES 条
  if (appendedSinceCompact >= 200) {
    appendedSinceCompact = 0;
    compactFile();
  }
}

/** 写入一条全局日志，返回日志条目 */
export function writeLog({ level, source, message, data } = {}) {
  const text = clip(message, MAX_MESSAGE).trim();
  if (!text) throw new Error('message 不能为空');
  const entry = {
    id: `log_${uid()}`,
    time: new Date().toISOString(),
    level: normalizeLevel(level),
    source: clip(source || 'app', 120),
    message: text,
    data: normalizeData(data),
  };
  entries.push(entry);
  if (entries.length > MAX_ENTRIES) entries = entries.slice(-MAX_ENTRIES);
  persist(entry);
  return entry;
}

/** 读取全局日志，默认按时间倒序（最新在前） */
export function listLogs({ limit = 50, level, source, since, order = 'desc' } = {}) {
  const max = Math.max(1, Math.min(500, Number(limit) || 50));
  const lv = level ? normalizeLevel(level) : '';
  const src = String(source || '').trim();
  const after = String(since || '').trim();
  let out = entries.filter((e) => {
    if (lv && e.level !== lv) return false;
    if (src && !String(e.source || '').includes(src)) return false;
    if (after && String(e.time) < after) return false;
    return true;
  });
  if (String(order).toLowerCase() !== 'asc') out = out.slice().reverse();
  return { total: out.length, count: Math.min(max, out.length), logs: out.slice(0, max) };
}

/** 清空全局日志 */
export function clearLogs() {
  entries = [];
  try { fs.writeFileSync(PATHS.logs, '', 'utf8'); } catch { /* ignore */ }
  return true;
}
