import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { PATHS } from './config.js';

const MAX_ITEMS = 500;
const uid = () => crypto.randomBytes(8).toString('hex');
const now = () => new Date().toISOString();

function load() {
  try {
    const list = JSON.parse(fs.readFileSync(PATHS.memories, 'utf8'));
    return Array.isArray(list)
      ? list.filter((m) => m && m.content).map((m) => ({
        ...m,
        title: String(m.title || '').trim() || '未命名记忆',
        tags: Array.isArray(m.tags) ? m.tags : [],
      }))
      : [];
  } catch {
    return [];
  }
}

let items = load();

function persist() {
  fs.mkdirSync(path.dirname(PATHS.memories), { recursive: true });
  const tmp = `${PATHS.memories}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(items, null, 2), 'utf8');
  fs.renameSync(tmp, PATHS.memories);
}

export function listMemories() {
  return [...items].sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
}

export function addMemory(title, content, tags = []) {
  const name = String(title || '').trim().slice(0, 80);
  const text = String(content || '').trim().slice(0, 4000);
  if (!name || !text) return null;
  const tagList = (Array.isArray(tags) ? tags : []).map((t) => String(t).slice(0, 40)).slice(0, 12);
  const existing = items.find((m) => m.content === text);
  if (existing) {
    existing.title = name;
    existing.updatedAt = now();
    if (tagList.length) existing.tags = tagList;
    persist();
    return existing;
  }
  const m = { id: uid(), title: name, content: text, tags: tagList, createdAt: now(), updatedAt: now() };
  items.unshift(m);
  items = items.slice(0, MAX_ITEMS);
  persist();
  return m;
}

export function deleteMemory(id) {
  const before = items.length;
  items = items.filter((m) => m.id !== id);
  if (items.length === before) return false;
  persist();
  return true;
}

export function searchMemories(query, limit = 5) {
  const q = String(query || '').toLowerCase().trim();
  if (!q) return listMemories().slice(0, limit);
  const words = q.split(/\s+/).filter(Boolean);
  return listMemories()
    .map((m) => {
      const text = `${m.title} ${m.content} ${(m.tags || []).join(' ')}`.toLowerCase();
      const score = words.reduce((n, w) => n + (text.includes(w) ? 1 : 0), 0);
      return { m, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => x.m);
}
