import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { PATHS } from './config.js';
import { parsePatch, applyPatch } from './vendor/jsdiff.mjs';

/* 模型可读写的唯一目录：项目根下的 workspace/。
   fs_* 工具在进程内做同样的路径校验；node_run 则用 Node 权限模型在子进程里强制限制。 */
export const WS = PATHS.workspace;

export function ensureWorkspace() {
  fs.mkdirSync(WS, { recursive: true });
  fs.mkdirSync(path.join(WS, '.runtime'), { recursive: true });
}

function inside(p) {
  const rel = path.relative(WS, p);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function cleanRel(input) {
  let raw = String(input ?? '.').trim();
  // 模型常把路径包在引号/反引号里，或使用反斜杠分隔
  raw = raw.replace(/^[`'"\s]+|[`'"\s]+$/g, '').replace(/\\/g, '/');
  return raw || '.';
}

function existsSafe(p) {
  try { return fs.existsSync(p); } catch { return false; }
}

/** 允许用 workspace/foo 这种写法，等同于根目录下的 foo */
function stripWorkspacePrefix(raw) {
  return raw.replace(/^(?:\.\/)?workspace\/+/i, '');
}

export function safePath(input) {
  const raw = cleanRel(input);
  const direct = path.resolve(WS, raw);
  if (!inside(direct)) {
    throw new Error(`路径超出 workspace 限制：${raw}（只允许 ${path.relative(PATHS.root, WS)}/ 内的文件）`);
  }

  const stripped = stripWorkspacePrefix(raw);
  if (stripped === raw) return direct;

  const alt = path.resolve(WS, stripped);
  if (!inside(alt)) return direct;
  // 已存在的路径优先；都不存在时（新建文件）避免生成 workspace/workspace/...
  if (existsSafe(direct)) return direct;
  if (existsSafe(alt)) return alt;
  return alt;
}

/** 按文件名在 workspace 内查找；仅用于读取时的兜底定位 */
function findByBasename(name) {
  const hits = [];
  const walk = (dir, depth) => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const ent of entries) {
      if (ent.name === '.runtime') continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        if (depth < 6) walk(full, depth + 1);
      } else if (ent.name === name && hits.length < 20) {
        hits.push(full);
      }
    }
  };
  walk(WS, 0);
  return hits;
}

/* ----------------------------- 读 / 写 / 列目录 ----------------------------- */
export function readFileText(rel, { offset = 1, limit = 400 } = {}) {
  let p = safePath(rel);
  let relocated = '';
  if (!existsSafe(p)) {
    const hits = findByBasename(path.basename(p));
    if (hits.length === 1) {
      p = hits[0];
      relocated = `（由 ${rel} 自动定位）`;
    } else if (hits.length > 1) {
      throw new Error(`文件不存在：${rel}；找到多个同名文件：${hits.map((h) => path.relative(WS, h)).slice(0, 5).join('、')}，请写完整路径`);
    } else {
      throw new Error(`文件不存在：${rel}（workspace 内没有该文件，可用 fs_list 查看）`);
    }
  }
  const stat = fs.statSync(p);
  if (stat.isDirectory()) throw new Error(`${rel} 是目录，请用 fs_list 查看`);
  const maxBytes = 2 * 1024 * 1024;
  if (stat.size > maxBytes) throw new Error(`${rel} 过大（${stat.size} 字节），最大支持 2MB`);
  const lines = fs.readFileSync(p, 'utf8').split(/\r?\n/);
  const start = Math.max(1, Math.floor(Number(offset) || 1));
  const count = Math.max(1, Math.min(4000, Number(limit) || 400));
  const slice = lines.slice(start - 1, start - 1 + count);
  const numbered = slice.map((l, i) => `${String(start + i).padStart(5)} | ${l}`).join('\n');
  const truncated = start - 1 + slice.length < lines.length;
  return `${path.relative(WS, p)}${relocated}（共 ${lines.length} 行${truncated ? `，以下为第 ${start}-${start + slice.length - 1} 行` : ''}）\n${numbered}`;
}

export function readWorkspaceText(rel, { maxBytes = 2 * 1024 * 1024 } = {}) {
  const p = safePath(rel);
  if (!fs.existsSync(p) || !fs.statSync(p).isFile()) throw new Error(`文件不存在：${rel}`);
  const size = fs.statSync(p).size;
  if (size > maxBytes) throw new Error(`${rel} 过大（${size} 字节），最大支持 ${maxBytes} 字节`);
  return fs.readFileSync(p, 'utf8');
}

export function writeFileText(rel, content, { append = false } = {}) {
  const p = safePath(rel);
  const text = String(content ?? '');
  if (Buffer.byteLength(text, 'utf8') > 2 * 1024 * 1024) throw new Error('内容超过 2MB，请拆分写入');
  fs.mkdirSync(path.dirname(p), { recursive: true });
  if (append && fs.existsSync(p)) fs.appendFileSync(p, text, 'utf8');
  else fs.writeFileSync(p, text, 'utf8');
  return `${append ? '已追加' : '已写入'} ${path.relative(WS, p)}（${Buffer.byteLength(text, 'utf8')} 字节）`;
}

/** 精确文本替换；oldString 必须唯一，除非 replaceAll */
export function editFileText(rel, oldString, newString, { replaceAll = false } = {}) {
  const p = safePath(rel);
  if (!fs.existsSync(p) || !fs.statSync(p).isFile()) throw new Error(`文件不存在：${rel}`);
  const oldText = String(oldString ?? '');
  if (!oldText) throw new Error('old_string 不能为空');
  const text = fs.readFileSync(p, 'utf8');
  const count = text.split(oldText).length - 1;
  if (!count) throw new Error(`未找到要替换的内容（${rel}）`);
  if (count > 1 && !replaceAll) {
    throw new Error(`找到 ${count} 处匹配。请补充更多上下文使其唯一，或设置 replace_all: true`);
  }
  const next = text.split(oldText).join(String(newString ?? ''));
  if (Buffer.byteLength(next, 'utf8') > 2 * 1024 * 1024) throw new Error('编辑后文件超过 2MB，请拆分处理');
  fs.writeFileSync(p, next, 'utf8');
  return `已编辑 ${path.relative(WS, p)}（替换 ${replaceAll ? count : 1} 处）`;
}

/** 去掉 git diff 的 a/ b/ 前缀；/dev/null 返回空 */
function diffPath(name) {
  const s = String(name || '').trim();
  if (!s || s === '/dev/null') return '';
  return s.replace(/^[ab]\//, '');
}

/** 应用 unified diff / git diff；path 可覆盖 diff 头里的文件名 */
export function applyFilePatch(diffText, { path: overridePath = '' } = {}) {
  const raw = String(diffText || '').trim();
  if (!raw) throw new Error('diff 不能为空');
  let patches;
  try {
    patches = parsePatch(raw);
  } catch (e) {
    throw new Error(`diff 解析失败：${e?.message || e}`);
  }
  if (!Array.isArray(patches) || !patches.length) throw new Error('diff 中没有可应用的补丁');
  if (overridePath && patches.length > 1) throw new Error('diff 包含多个文件，不能再用 path 覆盖文件名');

  const done = [];
  for (const patch of patches) {
    const rel = overridePath ? String(overridePath).trim() : (diffPath(patch.newFileName) || diffPath(patch.oldFileName));
    if (!rel) throw new Error('diff 缺少目标文件名；新建/删除文件请用 fs_write / node_run');
    const p = safePath(rel);
    if (!fs.existsSync(p) || !fs.statSync(p).isFile()) throw new Error(`目标文件不存在：${rel}`);
    const source = fs.readFileSync(p, 'utf8');
    const next = applyPatch(source, patch);
    if (typeof next !== 'string') throw new Error(`diff 无法应用到 ${rel}，请确认上下文与文件一致`);
    if (next === source) {
      done.push(`${rel}（无变化）`);
      continue;
    }
    if (Buffer.byteLength(next, 'utf8') > 2 * 1024 * 1024) throw new Error(`应用 diff 后 ${rel} 超过 2MB`);
    fs.writeFileSync(p, next, 'utf8');
    let added = 0;
    let removed = 0;
    for (const hunk of patch.hunks || []) {
      for (const line of hunk.lines || []) {
        if (line.startsWith('+')) added += 1;
        else if (line.startsWith('-')) removed += 1;
      }
    }
    done.push(`${rel}（+${added} -${removed}）`);
  }
  return `已应用 diff：${done.join('、')}`;
}

export function listDir(rel = '.', { recursive = false } = {}) {
  const p = safePath(rel);
  if (!fs.existsSync(p)) throw new Error(`路径不存在：${rel}`);
  const base = fs.statSync(p).isDirectory() ? p : path.dirname(p);
  const out = [];
  const walk = (dir, depth) => {
    for (const name of fs.readdirSync(dir)) {
      if (name === '.runtime') continue;
      const full = path.join(dir, name);
      let st;
      try { st = fs.statSync(full); } catch { continue; }
      const shown = path.relative(WS, full) + (st.isDirectory() ? '/' : '');
      out.push(st.isDirectory() ? `${shown}` : `${shown}  ${st.size} B`);
      if (recursive && st.isDirectory() && depth < 5) walk(full, depth + 1);
      if (out.length >= 800) return;
    }
  };
  if (fs.statSync(p).isDirectory()) walk(p, 0);
  else out.push(path.relative(WS, p));
  if (out.length) return `workspace/ 内路径（可直接作为 fs_read / fs_write 的 path）：\n${out.sort().join('\n')}`;
  return '（空目录）';
}

/* ----------------------------- 结构化文件操作（供 widget /api/workspace/* 使用） ----------------------------- */
const relOf = (p) => path.relative(WS, p).split(path.sep).join('/');

/** 列出目录条目（结构化，供 ore.fs.list） */
export function listDirEntries(rel = '.', { recursive = false, limit = 1000 } = {}) {
  const p = safePath(rel);
  if (!fs.existsSync(p)) throw new Error(`路径不存在：${rel}`);
  const st = fs.statSync(p);
  const max = Math.max(1, Math.min(5000, Number(limit) || 1000));
  const out = [];
  const walk = (dir, depth) => {
    if (out.length >= max) return;
    for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
      if (out.length >= max) return;
      if (d.name === '.runtime') continue;
      const full = path.join(dir, d.name);
      let s;
      try { s = fs.lstatSync(full); } catch { continue; }
      const type = d.isSymbolicLink() ? 'symlink' : d.isDirectory() ? 'dir' : 'file';
      out.push({
        name: d.name,
        path: relOf(full),
        type,
        size: type === 'file' ? s.size : 0,
        mtime: s.mtime.toISOString(),
      });
      if (recursive && type === 'dir' && depth < 8) walk(full, depth + 1);
    }
  };
  if (st.isDirectory()) walk(p, 0);
  else out.push({ name: path.basename(p), path: relOf(p), type: 'file', size: st.size, mtime: st.mtime.toISOString() });
  return out.sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'dir' ? -1 : 1));
}

/** 写入文件；encoding 支持 utf8 / base64 */
export function writeFileContent(rel, content, { encoding = 'utf8', append = false } = {}) {
  const p = safePath(rel);
  if (p === WS) throw new Error('不能写入 workspace 根目录');
  const enc = String(encoding || 'utf8').toLowerCase();
  if (enc !== 'utf8' && enc !== 'base64') throw new Error('encoding 只支持 utf8 / base64');
  const buf = enc === 'base64'
    ? Buffer.from(String(content ?? ''), 'base64')
    : Buffer.from(String(content ?? ''), 'utf8');
  if (buf.length > 8 * 1024 * 1024) throw new Error('文件超过 8MB，请拆分写入');
  fs.mkdirSync(path.dirname(p), { recursive: true });
  if (append) fs.appendFileSync(p, buf);
  else fs.writeFileSync(p, buf);
  return { path: relOf(p), size: buf.length, appended: Boolean(append) };
}

export function mkdirPath(rel) {
  const p = safePath(rel);
  if (p === WS) return { path: '', created: false };
  if (fs.existsSync(p)) {
    if (!fs.statSync(p).isDirectory()) throw new Error(`已存在同名文件：${rel}`);
    return { path: relOf(p), created: false };
  }
  fs.mkdirSync(p, { recursive: true });
  return { path: relOf(p), created: true };
}

export function deletePath(rel, { recursive = false } = {}) {
  const p = safePath(rel);
  if (p === WS) throw new Error('不能删除 workspace 根目录');
  if (!fs.existsSync(p)) throw new Error(`路径不存在：${rel}`);
  const st = fs.lstatSync(p);
  if (st.isDirectory() && !recursive && fs.readdirSync(p).length) {
    throw new Error('目录非空，需要 recursive: true 才能删除');
  }
  fs.rmSync(p, { recursive: Boolean(recursive), force: false });
  return { path: relOf(p), type: st.isDirectory() ? 'dir' : 'file' };
}

export function renamePath(from, to) {
  const src = safePath(from);
  const dst = safePath(to);
  if (src === WS || dst === WS) throw new Error('不能重命名 workspace 根目录');
  if (!fs.existsSync(src)) throw new Error(`路径不存在：${from}`);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.renameSync(src, dst);
  return { from: relOf(src), to: relOf(dst) };
}

/* ----------------------------- node_run ----------------------------- */
let permissionFlag;

/** 探测当前 Node 支持的权限模型开关；返回 --permission / --experimental-permission / null */
export function detectPermissionFlag() {
  if (permissionFlag !== undefined) return permissionFlag;
  permissionFlag = null;
  // NODE_OPTIONS 里的 preload 脚本会读取 workspace 之外的文件，被权限模型拦截；
  // 子进程不需要这些注入，直接去掉以免误判。
  const env = { ...process.env };
  delete env.NODE_OPTIONS;
  for (const flag of ['--permission', '--experimental-permission']) {
    try {
      execFileSync(process.execPath, [flag, '-e', ''], { timeout: 8000, stdio: 'ignore', env });
      permissionFlag = flag;
      break;
    } catch { /* 尝试下一个 */ }
  }
  return permissionFlag;
}

function pickExt(code) {
  const src = String(code || '');
  const hasImport = /(^|\n)\s*(import\s|export\s)/.test(src);
  const hasRequire = /\brequire\s*\(/.test(src);
  if (hasRequire && !hasImport) return '.cjs';
  return '.mjs';
}

/* node_run 可直接使用的内置库：检测到同名标识符时自动注入全局变量，
   例如 const zip = new JSZip()、new showdown.Converter()、katex.renderToString(...) */
const NODE_LIBS = {
  showdown: "import __ore_showdown from 'showdown'; globalThis.showdown = __ore_showdown;",
  JSZip: "import __ore_jszip from 'jszip'; globalThis.JSZip = __ore_jszip;",
  katex: "import __ore_katex from 'katex'; globalThis.katex = __ore_katex;",
  mathjs: "import * as __ore_mathjs from 'mathjs'; globalThis.mathjs = __ore_mathjs;",
  nerdamer: "import __ore_nerdamer from 'nerdamer'; globalThis.nerdamer = __ore_nerdamer;",
};

function preloadFileFor(code) {
  const src = String(code || '');
  const need = Object.keys(NODE_LIBS).filter((name) =>
    new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(src));
  if (!need.length) return null;
  const key = need.slice().sort().join('-');
  const file = path.join(WS, '.runtime', `preload-${key}.mjs`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, need.map((name) => NODE_LIBS[name]).join('\n') + '\n', 'utf8');
  return file;
}

/** 准备一次受权限模型约束的 Node 运行，供前台与后台任务共用 */
export function prepareNodeRun(code, { allowChildProcess = false } = {}) {
  ensureWorkspace();
  const flag = detectPermissionFlag();
  if (!flag) {
    throw new Error('当前 Node 版本不支持权限模型（--permission），无法安全执行。请升级到 Node 20+（推荐 22/24）后重试。');
  }
  const id = crypto.randomBytes(6).toString('hex');
  const file = path.join(WS, '.runtime', `run-${id}${pickExt(code)}`);
  fs.writeFileSync(file, String(code ?? ''), 'utf8');

  const nodeModules = path.join(PATHS.root, 'node_modules');
  const preload = preloadFileFor(code);
  const args = [
    flag,
    `--allow-fs-read=${WS}`,
    `--allow-fs-write=${WS}`,
    ...(allowChildProcess ? ['--allow-child-process'] : []),
    ...(fs.existsSync(nodeModules) ? [`--allow-fs-read=${nodeModules}`] : []),
    ...(preload ? [`--import=${preload}`] : []),
    file,
  ];
  const env = { ...process.env };
  delete env.NODE_OPTIONS;
  return { args, cwd: WS, env, file };
}

export async function runNode(code, { timeoutMs = 60000, allowChildProcess = false } = {}) {
  const { args, env, file } = prepareNodeRun(code, { allowChildProcess });

  const limit = 20000;
  const run = (ms) => new Promise((resolve) => {
    const child = spawn(process.execPath, args, {
      cwd: WS,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    let err = '';
    let killedBy = '';
    const timer = setTimeout(() => {
      killedBy = `超时（${Math.round(ms / 1000)}s）`;
      try { child.kill('SIGKILL'); } catch { /* ignore */ }
    }, ms);
    child.stdout.on('data', (d) => { if (out.length < limit * 2) out += d.toString('utf8'); });
    child.stderr.on('data', (d) => { if (err.length < limit * 2) err += d.toString('utf8'); });
    child.on('error', (e) => {
      clearTimeout(timer);
      resolve({ code: -1, signal: '', out, err: `${err}\n${e.message}`, killedBy });
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      resolve({ code, signal, out, err, killedBy, file });
    });
  });

  const r = await run(Math.max(1000, Math.min(10 * 60 * 1000, Number(timeoutMs) || 60000)));
  const trim = (s) => {
    const t = String(s || '').trim();
    return t.length > limit ? `${t.slice(0, limit)}\n…（输出已截断，共 ${t.length} 字符）` : t;
  };
  const parts = [`退出码: ${r.code}${r.signal ? `（信号 ${r.signal}）` : ''}${r.killedBy ? ` · ${r.killedBy}` : ''}`];
  if (trim(r.out)) parts.push(`stdout:\n${trim(r.out)}`);
  if (trim(r.err)) parts.push(`stderr:\n${trim(r.err)}`);
  if (!r.out.trim() && !r.err.trim()) parts.push('（没有输出）');
  return parts.join('\n\n');
}
