import fs from 'node:fs';
import crypto from 'node:crypto';
import { PATHS } from './config.js';

const EMPTY = { conversations: [] };

function read() {
  try {
    const data = JSON.parse(fs.readFileSync(PATHS.db, 'utf8'));
    if (!Array.isArray(data.conversations)) return { ...EMPTY };
    return data;
  } catch {
    return { ...EMPTY };
  }
}

let state = read();

function persist() {
  fs.mkdirSync(PATHS.data, { recursive: true });
  const tmp = `${PATHS.db}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8');
  fs.renameSync(tmp, PATHS.db);
}

export const uid = () => crypto.randomBytes(8).toString('hex');
const now = () => new Date().toISOString();

function titleFrom(text) {
  const t = (text || '').replace(/\s+/g, ' ').trim().slice(0, 28);
  return t || '新对话';
}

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
  persist();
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
  persist();
  return m;
}

export function updateMessageContent(id, messageId, content) {
  const c = getConversation(id);
  if (!c) return null;
  const m = c.messages.find((x) => x.id === messageId);
  if (!m) return null;
  m.content = content;
  c.updatedAt = now();
  persist();
  return m;
}

export function removeLastAssistant(id) {
  const c = getConversation(id);
  if (!c) return false;
  const last = [...c.messages].reverse().find((m) => m.role === 'assistant');
  if (!last) return false;
  c.messages = c.messages.filter((m) => m.id !== last.id);
  c.updatedAt = now();
  persist();
  return true;
}

export function renameConversation(id, title) {
  const c = getConversation(id);
  if (!c) return null;
  c.title = String(title).slice(0, 80) || '未命名';
  c.updatedAt = now();
  persist();
  return c;
}

export function deleteConversation(id) {
  const before = state.conversations.length;
  state.conversations = state.conversations.filter((c) => c.id !== id);
  if (state.conversations.length === before) return false;
  persist();
  return true;
}

export function clearMessages(id) {
  const c = getConversation(id);
  if (!c) return false;
  c.messages = [];
  c.updatedAt = now();
  persist();
  return true;
}

export function ensureDirs() {
  fs.mkdirSync(PATHS.data, { recursive: true });
  fs.mkdirSync(PATHS.cache, { recursive: true });
}
