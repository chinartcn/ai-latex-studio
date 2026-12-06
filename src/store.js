import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { PATHS } from './config.js';

export const uid = () => crypto.randomBytes(8).toString('hex');
const now = () => new Date().toISOString();

function titleFrom(text) {
  const t = (text || '').replace(/\s+/g, ' ').trim().slice(0, 28);
  return t || '新对话';
}

function convFile(id) {
  return path.join(PATHS.conversations, `${id}.json`);
}

function writeConversation(c) {
  fs.mkdirSync(PATHS.conversations, { recursive: true });
  const f = convFile(c.id);
  const tmp = `${f}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(c, null, 2), 'utf8');
  fs.renameSync(tmp, f);
}

function removeConversationFile(id) {
  try { fs.rmSync(convFile(id), { force: true }); } catch { /* ignore */ }
}

/* 兼容旧版单文件 db.json：首次启动时拆分到 data/conversations/*.json */
function migrateLegacy() {
  fs.mkdirSync(PATHS.conversations, { recursive: true });
  let legacy;
  try { legacy = JSON.parse(fs.readFileSync(PATHS.db, 'utf8')); } catch { return; }
  if (!Array.isArray(legacy.conversations) || !legacy.conversations.length) return;
  for (const c of legacy.conversations) {
    if (!c?.id || fs.existsSync(convFile(c.id))) continue;
    writeConversation(c);
  }
  try { fs.renameSync(PATHS.db, `${PATHS.db}.migrated`); } catch { /* ignore */ }
}

function loadConversations() {
  migrateLegacy();
  fs.mkdirSync(PATHS.conversations, { recursive: true });
  const out = [];
  for (const f of fs.readdirSync(PATHS.conversations)) {
    if (!f.endsWith('.json')) continue;
    try {
      const c = JSON.parse(fs.readFileSync(path.join(PATHS.conversations, f), 'utf8'));
      if (c?.id && Array.isArray(c.messages)) out.push(c);
    } catch { /* skip broken file */ }
  }
  return out;
}

const state = { conversations: loadConversations() };

export function listConversations() {
  return [...state.conversations]
    .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''))
    .map(({ id, title, createdAt, updatedAt, messages }) => ({
      id, title, createdAt, updatedAt, count: messages.length,
    }));
}

export function getConversation(id) {
  return state.conversations.find((c) => c.id === id) || null;
}

export function createConversation(title) {
  const c = {
    id: uid(),
    title: title || '新对话',
    createdAt: now(),
    updatedAt: now(),
    messages: [],
  };
  state.conversations.push(c);
  writeConversation(c);
  return c;
}

export function appendMessage(id, role, content, extra = {}) {
  const c = getConversation(id);
  if (!c) return null;
  const m = { id: uid(), role, content, createdAt: now(), ...extra };
  c.messages.push(m);
  c.updatedAt = now();
  if (role === 'user' && c.messages.filter((x) => x.role === 'user').length === 1) {
    c.title = titleFrom(content);
  }
  writeConversation(c);
  return m;
}

export function updateMessageContent(id, messageId, content) {
  const c = getConversation(id);
  if (!c) return null;
  const m = c.messages.find((x) => x.id === messageId);
  if (!m) return null;
  m.content = content;
  c.updatedAt = now();
  writeConversation(c);
  return m;
}

/** 整体替换消息数组（用于工具调用历史压缩等批量改写） */
export function updateMessages(id, fn) {
  const c = getConversation(id);
  if (!c) return null;
  const next = fn([...c.messages], c);
  if (Array.isArray(next)) c.messages = next;
  c.updatedAt = now();
  writeConversation(c);
  return c;
}

export function updateMessage(id, messageId, patch = {}) {
  const c = getConversation(id);
  if (!c) return null;
  const m = c.messages.find((x) => x.id === messageId);
  if (!m) return null;
  Object.assign(m, patch);
  c.updatedAt = now();
  writeConversation(c);
  return m;
}

/** 删除指定消息及其之后的所有消息（用于「编辑重发」替换原提问） */
export function truncateFrom(id, messageId) {
  const c = getConversation(id);
  if (!c) return false;
  const idx = c.messages.findIndex((m) => m.id === messageId);
  if (idx < 0) return false;
  c.messages = c.messages.slice(0, idx);
  c.updatedAt = now();
  writeConversation(c);
  return true;
}

export function removeLastAssistant(id) {  const c = getConversation(id);
  if (!c) return false;
  const last = [...c.messages].reverse().find((m) => m.role === 'assistant');
  if (!last) return false;
  c.messages = c.messages.filter((m) => m.id !== last.id);
  c.updatedAt = now();
  writeConversation(c);
  return true;
}

export function renameConversation(id, title) {
  const c = getConversation(id);
  if (!c) return null;
  c.title = String(title).slice(0, 80) || '未命名';
  c.updatedAt = now();
  writeConversation(c);
  return c;
}

export function deleteConversation(id) {
  const before = state.conversations.length;
  state.conversations = state.conversations.filter((c) => c.id !== id);
  if (state.conversations.length === before) return false;
  removeConversationFile(id);
  return true;
}

export function clearMessages(id) {
  const c = getConversation(id);
  if (!c) return false;
  c.messages = [];
  c.updatedAt = now();
  writeConversation(c);
  return true;
}

export function ensureDirs() {
  fs.mkdirSync(PATHS.data, { recursive: true });
  fs.mkdirSync(PATHS.conversations, { recursive: true });
  fs.mkdirSync(PATHS.cache, { recursive: true });
  fs.mkdirSync(PATHS.widgets, { recursive: true });
  fs.mkdirSync(PATHS.workspace, { recursive: true });
}
