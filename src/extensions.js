/* 自定义扩展系统：
   - data/extensions/<id>/manifest.json + 入口 ESM 模块；
   - 观察性钩子（chat/message/tool 等）与扩展自定义钩子；
   - 声明式 UI 注入槽位（iframe 承载扩展页面）；
   - zip 导入导出，AI 可通过工具创建与管理扩展。 */

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import JSZip from 'jszip';
import { PATHS } from './config.js';
import { safePath } from './workspace.js';

const ROOT = PATHS.extensions;

/* 扩展可直接使用的内置库：ctx.libs.showdown / ctx.libs.jszip / ctx.libs.JSZip / katex / mathjs / nerdamer */
const requireFromHere = createRequire(import.meta.url);
const EXT_LIB_SPECS = {
  showdown: 'showdown',
  jszip: 'jszip',
  JSZip: 'jszip',
  katex: 'katex',
  mathjs: 'mathjs',
  nerdamer: 'nerdamer',
};
const extLibCache = new Map();
function loadExtLib(name) {
  const spec = EXT_LIB_SPECS[String(name)];
  if (!spec) throw new Error(`未开放的内置库：${name}。可用：${Object.keys(EXT_LIB_SPECS).join(', ')}`);
  if (!extLibCache.has(spec)) {
    try { extLibCache.set(spec, requireFromHere(spec)); } catch { extLibCache.set(spec, null); }
  }
  const mod = extLibCache.get(spec);
  if (mod == null) throw new Error(`内置库加载失败：${spec}`);
  return mod;
}
const extLibs = {};
for (const name of Object.keys(EXT_LIB_SPECS)) {
  Object.defineProperty(extLibs, name, { enumerable: true, get: () => loadExtLib(name) });
}
const STATE_FILE = path.join(ROOT, '.state.json');

/** id -> { manifest, enabled, loaded, error, cleanup } */
const registry = new Map();
/** hookName -> Map(extId -> Set<fn>) */
const hooks = new Map();

export const UI_SLOTS = ['topbar.actions', 'sidebar.tools', 'chat.belowComposer', 'statusbar'];
export const HOOK_NAMES = [
  'chat:start', 'chat:done', 'chat:error',
  'message:user', 'message:assistant',
  'tool:before', 'tool:after',
  'history:compact', 'history:compacted',
  'conversation:create',
];

function ensureDirs() {
  fs.mkdirSync(ROOT, { recursive: true });
}

export function validId(id) {
  return /^[a-z0-9][a-z0-9._-]{0,63}$/i.test(String(id || ''));
}

function loadState() {
  try {
    const raw = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    return raw && typeof raw === 'object' ? raw : {};
  } catch {
    return {};
  }
}

let state = loadState();

function saveState() {
  ensureDirs();
  const tmp = `${STATE_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8');
  fs.renameSync(tmp, STATE_FILE);
}

function extDir(id) {
  return path.join(ROOT, id);
}

/** 解析扩展内相对路径，拒绝越界访问 */
export function resolveExtFile(id, rel) {
  if (!validId(id)) return null;
  const base = extDir(id);
  const file = path.resolve(base, String(rel || '').replace(/^\/+/, ''));
  if (file !== base && !file.startsWith(base + path.sep)) return null;
  return file;
}

function readManifest(id) {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(extDir(id), 'manifest.json'), 'utf8'));
    return raw && typeof raw === 'object' ? raw : null;
  } catch {
    return null;
  }
}

function writeManifest(id, manifest) {
  const dir = extDir(id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'manifest.json'),
    JSON.stringify(manifest, null, 2),
    'utf8',
  );
}

function normalizeManifest(id, input) {
  const m = input && typeof input === 'object' ? input : {};
  const ui = Array.isArray(m.ui)
    ? m.ui.filter((u) => u && typeof u === 'object' && (u.page || u.html)).map((u) => ({
      slot: UI_SLOTS.includes(u.slot) ? u.slot : 'sidebar.tools',
      title: String(u.title || m.name || id).slice(0, 80),
      page: u.page ? String(u.page).slice(0, 300) : '',
      html: u.html ? String(u.html).slice(0, 20000) : '',
      height: Math.max(20, Math.min(1200, Number(u.height) || (u.slot === 'statusbar' ? 28 : 220))),
      width: Math.max(40, Math.min(1200, Number(u.width) || 280)),
    })).slice(0, 8)
    : [];
  const commands = Array.isArray(m.commands)
    ? m.commands
      .filter((c) => c && typeof c === 'object')
      .map((c) => ({
        id: String(c.id || c.title || '').slice(0, 60),
        title: String(c.title || c.id || '').slice(0, 80),
        description: String(c.description || '').slice(0, 200),
        prompt: String(c.prompt || '').slice(0, 4000),
        action: String(c.action || '').slice(0, 120),
      }))
      .filter((c) => c.title)
      .slice(0, 20)
    : [];
  // 顶栏自定义：数组 = 固定显示的动作 id；对象 { pinned, hide }
  const topRaw = m.topbar;
  const topArray = Array.isArray(topRaw) ? topRaw : (topRaw && Array.isArray(topRaw.pinned) ? topRaw.pinned : []);
  const hideArray = topRaw && !Array.isArray(topRaw) && Array.isArray(topRaw.hide) ? topRaw.hide : [];
  const cleanIds = (arr) => arr
    .filter((x) => typeof x === 'string')
    .map((x) => x.trim().slice(0, 40))
    .filter(Boolean)
    .slice(0, 20);
  const topbar = {
    pinned: cleanIds(topArray),
    hide: cleanIds(hideArray),
  };
  return {
    id,
    name: String(m.name || id).slice(0, 80),
    version: String(m.version || '1.0.0').slice(0, 32),
    description: String(m.description || '').slice(0, 1200),
    author: String(m.author || '').slice(0, 80),
    main: String(m.main || 'index.js').slice(0, 200),
    ui,
    commands,
    topbar,
  };
}

/* ------------------------------- 钩子 ------------------------------- */

function removeHandlers(extId) {
  for (const [name, byExt] of hooks) {
    byExt.delete(extId);
    if (!byExt.size) hooks.delete(name);
  }
}

function addHandler(extId, name, fn) {
  if (typeof fn !== 'function') return () => {};
  const key = String(name || '').slice(0, 120);
  if (!key) return () => {};
  if (!hooks.has(key)) hooks.set(key, new Map());
  const byExt = hooks.get(key);
  if (!byExt.has(extId)) byExt.set(extId, new Set());
  byExt.get(extId).add(fn);
  return () => {
    byExt.get(extId)?.delete(fn);
    if (!byExt.get(extId)?.size) byExt.delete(extId);
    if (!byExt.size) hooks.delete(key);
  };
}

/** 触发钩子；单个扩展抛错不会影响其它扩展与主流程 */
export async function emitHook(name, payload) {
  const byExt = hooks.get(name);
  if (!byExt || !byExt.size) return;
  const jobs = [];
  for (const [extId, fns] of byExt) {
    for (const fn of fns) {
      try {
        const out = fn(payload);
        if (out && typeof out.then === 'function') jobs.push(out.catch((e) => logExt(extId, name, e)));
      } catch (e) {
        logExt(extId, name, e);
      }
    }
  }
  if (jobs.length) await Promise.allSettled(jobs);
}

function logExt(id, where, err) {
  console.error(`[extension:${id}] ${where}: ${err?.message || err}`);
}

/**
 * 可改写钩子：扩展可以修改 payload（如 keepRounds / messages）或返回
 * 新对象 { keepRounds?, messages?, interval? } / 消息数组来定制结果。
 */
export async function runTransformHook(name, payload) {
  const byExt = hooks.get(name);
  if (!byExt || !byExt.size) return payload;
  const ctx = { ...payload };
  for (const [extId, fns] of byExt) {
    for (const fn of fns) {
      try {
        const out = await fn(ctx);
        if (Array.isArray(out)) { ctx.messages = out; ctx.customized = true; }
        else if (out && typeof out === 'object') {
          if (Array.isArray(out.messages)) { ctx.messages = out.messages; ctx.customized = true; }
          if (Number.isFinite(Number(out.keepRounds))) ctx.keepRounds = Number(out.keepRounds);
          if (Number.isFinite(Number(out.interval))) ctx.interval = Number(out.interval);
        }
      } catch (e) {
        logExt(extId, name, e);
      }
    }
  }
  return ctx;
}

/* ----------------------------- 存储与上下文 ----------------------------- */

function storeFile(id) {
  return path.join(extDir(id), 'store.json');
}

function readStore(id) {
  try {
    const raw = JSON.parse(fs.readFileSync(storeFile(id), 'utf8'));
    return raw && typeof raw === 'object' ? raw : {};
  } catch {
    return {};
  }
}

function writeStore(id, data) {
  const file = storeFile(id);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8');
}

/** 供扩展 UI / API 读取自身持久化数据 */
export function readExtensionStore(id) {
  if (!validId(id)) return {};
  return readStore(id);
}

/* 扩展定时器：禁用/卸载时由宿主统一清理 */
const extTimers = new Map();
function trackTimer(id, handle) {
  if (!extTimers.has(id)) extTimers.set(id, new Set());
  extTimers.get(id).add(handle);
  return handle;
}
function untrackTimer(id, handle) {
  extTimers.get(id)?.delete(handle);
}
function clearExtTimers(id) {
  const set = extTimers.get(id);
  if (!set) return;
  for (const h of set) { clearInterval(h); clearTimeout(h); }
  extTimers.delete(id);
}

/* 平台级 UI 钩子：扩展入口可以 emit('ui:openWindow') 直接创建悬浮窗 */
let uiHooks = { openWindow: null, closeWindow: null, updateWidget: null };

export function setUiHooks(next) {
  uiHooks = { ...uiHooks, ...(next || {}) };
}

async function emitFromExtension(extId, name, payload) {
  try {
    if (name === 'ui:openWindow' && typeof uiHooks.openWindow === 'function') {
      const result = await uiHooks.openWindow({ ...(payload || {}), extId });
      return { ok: true, widget: result };
    }
    if (name === 'ui:closeWindow' && typeof uiHooks.closeWindow === 'function') {
      const result = await uiHooks.closeWindow({ ...(payload || {}), extId });
      return { ok: true, widget: result };
    }
  } catch (e) {
    logExt(extId, name, e);
    return { ok: false, error: e?.message || String(e) };
  }
  await emitHook(name, payload);
  return { ok: true };
}

function makeContext(entry) {
  const id = entry.manifest.id;
  return {
    id,
    manifest: entry.manifest,
    workspace: PATHS.workspace,
    libs: extLibs,
    lib: (name) => loadExtLib(name),
    // 从 workspace 导入本地 JS 模块（可先写好复用脚本，再在扩展里 import）
    importJS: (rel) => {
      const abs = safePath(rel);
      if (!fs.existsSync(abs)) throw new Error(`文件不存在：${rel}`);
      return import(`${pathToFileURL(abs).href}?v=${Date.now()}`);
    },
    hooks: {
      on: (name, fn) => addHandler(id, name, fn),
      emit: (name, payload) => emitFromExtension(id, String(name || ''), payload),
    },
    store: {
      get: (key, fallback) => {
        const data = readStore(id);
        return Object.prototype.hasOwnProperty.call(data, key) ? data[key] : fallback;
      },
      set: (key, value) => {
        const data = readStore(id);
        data[key] = value;
        writeStore(id, data);
      },
      delete: (key) => {
        const data = readStore(id);
        delete data[key];
        writeStore(id, data);
      },
    },
    log: (...args) => console.log(`[extension:${id}]`, ...args),
    setInterval: (fn, ms) => {
      if (typeof fn !== 'function') throw new Error('setInterval 需要函数');
      const h = setInterval(() => {
        try { fn(); } catch (e) { logExt(id, 'setInterval', e); }
      }, Math.max(16, Number(ms) || 1000));
      return trackTimer(id, h);
    },
    setTimeout: (fn, ms) => {
      if (typeof fn !== 'function') throw new Error('setTimeout 需要函数');
      const h = setTimeout(() => {
        untrackTimer(id, h);
        try { fn(); } catch (e) { logExt(id, 'setTimeout', e); }
      }, Math.max(0, Number(ms) || 0));
      return trackTimer(id, h);
    },
    clearInterval: (h) => { clearInterval(h); untrackTimer(id, h); },
    clearTimeout: (h) => { clearTimeout(h); untrackTimer(id, h); },
    updateWidget: (widgetId, patch) => {
      if (typeof uiHooks.updateWidget !== 'function') throw new Error('当前宿主不支持 updateWidget');
      return uiHooks.updateWidget({ widgetId, ...(patch || {}), extId: id });
    },
  };
}

/* ------------------------------ 加载与卸载 ------------------------------ */

export async function unloadExtension(id) {
  const entry = registry.get(id);
  if (!entry) return;
  removeHandlers(id);
  clearExtTimers(id);
  try {
    if (typeof entry.cleanup === 'function') await entry.cleanup();
    else if (entry.module && typeof entry.module.deactivate === 'function') await entry.module.deactivate();
  } catch (e) {
    logExt(id, 'deactivate', e);
  }
  entry.loaded = false;
  entry.enabled = Boolean(state[id]);
  entry.module = null;
  entry.cleanup = null;
}

export async function loadExtension(id) {
  await unloadExtension(id);
  const manifest = readManifest(id);
  if (!manifest) {
    registry.set(id, { manifest: null, enabled: Boolean(state[id]), loaded: false, error: '缺少 manifest.json' });
    return;
  }
  const entry = registry.get(id) || {};
  entry.manifest = normalizeManifest(id, manifest);
  entry.enabled = Boolean(state[id]);
  entry.error = '';
  registry.set(id, entry);
  if (!entry.enabled) return;

  const mainRel = entry.manifest.main || 'index.js';
  const mainFile = resolveExtFile(id, mainRel);
  if (!mainFile || !fs.existsSync(mainFile)) {
    entry.error = `入口文件不存在：${mainRel}`;
    registry.set(id, entry);
    return;
  }
  try {
    const url = `${pathToFileURL(mainFile).href}?v=${Date.now()}`;
    const mod = await import(url);
    entry.module = mod;
    if (typeof mod.activate === 'function') {
      const out = await mod.activate(makeContext(entry));
      if (typeof out === 'function') entry.cleanup = out;
    }
    entry.loaded = true;
    entry.error = '';
  } catch (e) {
    entry.loaded = false;
    entry.error = `加载失败：${e?.message || e}`;
    logExt(id, 'activate', e);
  }
  registry.set(id, entry);
}

/** 服务启动时加载所有已启用扩展 */
export async function initExtensions() {
  ensureDirs();
  state = loadState();
  registry.clear();
  for (const id of fs.readdirSync(ROOT, { withFileTypes: true })) {
    if (!id.isDirectory() || !validId(id.name)) continue;
    const manifest = readManifest(id.name);
    registry.set(id.name, {
      manifest: manifest ? normalizeManifest(id.name, manifest) : null,
      enabled: Boolean(state[id.name]),
      loaded: false,
      error: manifest ? '' : '缺少 manifest.json',
    });
  }
  for (const id of registry.keys()) {
    if (Boolean(state[id])) await loadExtension(id);
  }
}

/* ------------------------------- 查询/管理 ------------------------------- */

export function publicExtension(entry) {
  if (!entry?.manifest) return null;
  const m = entry.manifest;
  return {
    id: m.id,
    name: m.name,
    version: m.version,
    description: m.description,
    author: m.author,
    enabled: Boolean(entry.enabled),
    loaded: Boolean(entry.loaded),
    error: entry.error || '',
    commands: Array.isArray(m.commands) ? m.commands : [],
    topbar: m.topbar || { pinned: [], hide: [] },
    ui: m.ui.map((u, index) => ({
      extId: m.id,
      slot: u.slot,
      title: u.title,
      height: u.height,
      width: u.width,
      page: u.page,
      html: u.html,
      url: u.page ? `/extensions/${encodeURIComponent(m.id)}/files/${u.page}` : '',
      index,
    })),
  };
}

export function listExtensions({ enabledOnly = false } = {}) {
  ensureDirs();
  // 兼容磁盘上新增但未进入 registry 的目录
  for (const item of fs.readdirSync(ROOT, { withFileTypes: true })) {
    if (!item.isDirectory() || !validId(item.name) || registry.has(item.name)) continue;
    const manifest = readManifest(item.name);
    if (!manifest) continue;
    registry.set(item.name, {
      manifest: normalizeManifest(item.name, manifest),
      enabled: Boolean(state[item.name]),
      loaded: false,
      error: '',
    });
  }
  return [...registry.values()]
    .filter((e) => e.manifest && (!enabledOnly || e.enabled))
    .map(publicExtension)
    .filter(Boolean)
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function getExtension(id) {
  return listExtensions().find((e) => e.id === id) || null;
}

export async function setExtensionEnabled(id, enabled) {
  if (!validId(id)) return { error: '非法扩展 id' };
  if (!readManifest(id)) return { error: `扩展不存在：${id}` };
  state[id] = Boolean(enabled);
  saveState();
  if (enabled) await loadExtension(id);
  else await unloadExtension(id);
  return { ok: true, extension: getExtension(id) };
}

function writeExtensionFile(id, rel, content) {
  const file = resolveExtFile(id, rel);
  if (!file) throw new Error(`非法文件路径：${rel}`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, String(content ?? ''), 'utf8');
  return file;
}

/**
 * 创建或更新扩展。files 为 [{path, content}]，会自动写入 manifest.json。
 * enabled=true 时写入后立即加载。
 */
export async function createExtension({ id, manifest, files, enabled = false } = {}) {
  if (!validId(id)) return { error: '扩展 id 只能包含字母、数字、点、下划线和短横线' };
  const dir = extDir(id);
  fs.mkdirSync(dir, { recursive: true });
  const normalized = normalizeManifest(id, { ...(manifest || {}), id });
  writeManifest(id, normalized);
  for (const f of Array.isArray(files) ? files : []) {
    if (!f || !f.path) continue;
    writeExtensionFile(id, f.path, f.content);
  }
  state[id] = Boolean(enabled);
  saveState();
  if (enabled) await loadExtension(id);
  else {
    await unloadExtension(id);
    registry.set(id, {
      manifest: normalized,
      enabled: false,
      loaded: false,
      error: '',
    });
  }
  return { ok: true, extension: getExtension(id) };
}

export async function writeExtensionFileById(id, rel, content) {
  if (!validId(id) || !readManifest(id)) return { error: `扩展不存在：${id}` };
  try {
    writeExtensionFile(id, rel, content);
  } catch (e) {
    return { error: e.message };
  }
  if (state[id]) await loadExtension(id);
  return { ok: true, extension: getExtension(id) };
}

export async function deleteExtension(id) {
  if (!validId(id)) return { error: '非法扩展 id' };
  await unloadExtension(id);
  registry.delete(id);
  delete state[id];
  saveState();
  fs.rmSync(extDir(id), { recursive: true, force: true });
  return { ok: true };
}

/* -------------------------------- zip -------------------------------- */

const SKIP_ON_EXPORT = new Set(['store.json']);

/** 导出为 zip buffer，过滤运行时产生的 store 与状态文件 */
export async function exportExtensionZip(id) {
  if (!validId(id) || !readManifest(id)) throw new Error(`扩展不存在：${id}`);
  const zip = new JSZip();
  const base = extDir(id);
  const walk = (dir, prefix) => {
    for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
      const rel = prefix ? `${prefix}/${item.name}` : item.name;
      if (SKIP_ON_EXPORT.has(rel)) continue;
      const full = path.join(dir, item.name);
      if (item.isDirectory()) walk(full, rel);
      else zip.file(rel, fs.readFileSync(full));
    }
  };
  walk(base, '');
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

/** 从 zip 安装扩展：兼容 zip 根目录直接放文件或仅有一层目录的情况 */
export async function installExtensionZip(buffer) {
  const zip = await JSZip.loadAsync(buffer);
  const entries = Object.values(zip.files).filter((f) => !f.dir);
  const manifestEntry = entries.find((f) => /(^|\/)manifest\.json$/.test(f.name));
  if (!manifestEntry) throw new Error('zip 中缺少 manifest.json');
  const prefix = manifestEntry.name.slice(0, -'manifest.json'.length);
  let manifest;
  try {
    manifest = JSON.parse(await manifestEntry.async('string'));
  } catch {
    throw new Error('manifest.json 不是合法 JSON');
  }
  const id = String(manifest.id || '').trim();
  if (!validId(id)) throw new Error('manifest.json 中的 id 非法');
  const dir = extDir(id);
  fs.mkdirSync(dir, { recursive: true });
  for (const file of entries) {
    if (!file.name.startsWith(prefix)) continue;
    const rel = file.name.slice(prefix.length);
    if (!rel || rel === '.state.json') continue;
    const target = resolveExtFile(id, rel);
    if (!target) continue;
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, await file.async('nodebuffer'));
  }
  const normalized = normalizeManifest(id, manifest);
  writeManifest(id, normalized);
  state[id] = true;
  saveState();
  await loadExtension(id);
  return { ok: true, id, extension: getExtension(id) };
}
