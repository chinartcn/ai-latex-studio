import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import vm from 'node:vm';
import { PATHS } from './config.js';
import * as workspace from './workspace.js';
import { createNumericEvaluator, solveForVariable } from './math.js';
import { compileCanvasDsl } from './canvas-dsl.js';
import { canvasMathImport, callMathModuleFunction } from './mathdsl.js';

/* 服务端画布：优先 @napi-rs/canvas，缺少原生绑定时回退 node-canvas
   （Termux 可用 @irithell-js/canvas-termux 或 canvas）。画布以 JSON 操作序列持久化，
   可先创建空画布，之后多次追加绘制，最后输出 PNG。默认字体为内置 Minecraft。
   所有原生模块都延迟加载：缺少可用后端时服务仍可启动，仅画布工具报错。 */

let backend = null;
let backendFailure = null;

const BACKEND_CANDIDATES = ['@napi-rs/canvas', '@irithell-js/canvas-termux', 'canvas'];

const CANVAS_OPS = ['rect', 'circle', 'ellipse', 'line', 'bezier', 'spline', 'curve', 'polygon', 'polyline', 'arc', 'star', 'plot', 'implicit', 'text', 'path', 'image', 'background', 'clear', 'script', 'call', 'shape'];

const PLOT_COLORS = ['#2563eb', '#ef4444', '#16a34a', '#f59e0b', '#a855f7', '#0ea5e9', '#db2777', '#65a30d'];

function makeBackend(spec, mod) {
  const m = mod && typeof mod.createCanvas === 'function' ? mod : (mod?.default || {});
  if (typeof m.createCanvas !== 'function') throw new Error('缺少 createCanvas');
  const kind = spec === '@napi-rs/canvas' ? 'napi' : 'canvas';
  return {
    name: spec,
    kind,
    createCanvas: m.createCanvas,
    loadImage: m.loadImage,
    Path2D: m.Path2D,
    encode(canvas, format) {
      if (typeof canvas.encode === 'function') return canvas.encode(format);
      if (format === 'webp' || format === 'avif') {
        throw new Error(`当前画布后端（${spec}）不支持 ${format.toUpperCase()}，请改用 PNG 或 JPEG`);
      }
      return canvas.toBuffer(format === 'jpeg' ? 'image/jpeg' : 'image/png');
    },
    registerFont(file, family) {
      if (kind === 'napi') {
        if (!m.GlobalFonts?.registerFromPath) throw new Error('GlobalFonts 不可用');
        m.GlobalFonts.registerFromPath(file, family);
      } else if (typeof m.registerFont === 'function') {
        m.registerFont(file, { family });
      }
    },
  };
}

async function getBackend() {
  if (backend) return backend;
  if (backendFailure) throw backendFailure;
  const errors = [];
  for (const spec of BACKEND_CANDIDATES) {
    try {
      backend = makeBackend(spec, await import(spec));
      return backend;
    } catch (e) {
      errors.push(`${spec}: ${e.message}`);
    }
  }
  backendFailure = new Error(
    `服务端画布不可用：${process.platform}-${process.arch} 没有可用的画布模块。` +
    '可安装 @napi-rs/canvas 对应平台包；Termux 可安装 @irithell-js/canvas-termux 或 canvas（需 cairo/pango）。' +
    `原始错误：${errors.join(' | ')}`,
  );
  throw backendFailure;
}

/** 当前可用的画布后端（供安装脚本 / 设置页探测） */
export async function canvasBackendInfo() {
  const b = await getBackend();
  return { name: b.name, kind: b.kind };
}

const DIR = path.join(PATHS.data, 'canvases');
const MAX_SIZE = 2048;
const MIN_SIZE = 32;
const MAX_OPS_PER_CALL = 200;
const MAX_OPS_TOTAL = 5000;
const MAX_SCRIPT_CHARS = 200000;
const MAX_DEF_BODY_CHARS = 20000;
const MAX_CANVAS_FILE_CHARS = 200000;
export const DEFAULT_FONT = 'Minecraft';
const PNG_REL_DIR = 'canvas';

// 脚本“循环 JIT”缓存：首次渲染时执行一次脚本并录制生成的 op，
// 之后变量/图形定义不变时直接重放录制结果，避免每次渲染都重跑循环。
const scriptJitCache = new WeakMap();
const JIT_MAX_OPS = 20000;
const JIT_SKIP_RE = /\bctx\s*[.\[(]|\bcanvas\s*[.\[(]|\bsetVar\s*\(|\bMath\.random\b|\bDate\.now\b|\bnew\s+Date\b|\bperformance\.now\b/;

let fontsReady = false;

export function ensureFonts(n) {
  if (fontsReady) return;
  const dir = path.join(PATHS.root, 'vendor', 'oreui', 'assets', 'fonts');
  const list = [
    ['minecraft-regular.ttf', 'Minecraft'],
    ['minecraft-ten.ttf', 'Minecraft Ten'],
  ];
  for (const [file, family] of list) {
    const abs = path.join(dir, file);
    if (!fs.existsSync(abs)) continue;
    try { n.registerFont(abs, family); } catch { /* 字体缺失或后端不支持时回退系统字体 */ }
  }
  fontsReady = true;
}

function clamp(n, min, max, fallback) {
  const v = Number(n);
  if (!Number.isFinite(v)) return fallback;
  return Math.max(min, Math.min(max, Math.round(v)));
}

function docFile(id) {
  return path.join(DIR, `${id}.json`);
}

function validId(id) {
  return /^cv_[a-f0-9]{8,32}$/i.test(String(id || ''));
}

function loadAll() {
  const map = new Map();
  try {
    fs.mkdirSync(DIR, { recursive: true });
    for (const name of fs.readdirSync(DIR)) {
      if (!name.endsWith('.json')) continue;
      try {
        const doc = JSON.parse(fs.readFileSync(path.join(DIR, name), 'utf8'));
        if (doc?.id && validId(doc.id)) map.set(doc.id, doc);
      } catch { /* 跳过损坏文件 */ }
    }
  } catch { /* ignore */ }
  return map;
}

const docs = loadAll();

function saveDoc(doc) {
  doc.updatedAt = new Date().toISOString();
  fs.mkdirSync(DIR, { recursive: true });
  const file = docFile(doc.id);
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(doc, null, 2), 'utf8');
  fs.renameSync(tmp, file);
}

export function createCanvasDoc({ width, height, background } = {}) {
  const doc = {
    id: `cv_${crypto.randomBytes(6).toString('hex')}`,
    width: clamp(width, MIN_SIZE, MAX_SIZE, 800),
    height: clamp(height, MIN_SIZE, MAX_SIZE, 480),
    background: background === undefined ? '#ffffff' : String(background),
    ops: [],
    vars: {},
    defs: {},
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  docs.set(doc.id, doc);
  saveDoc(doc);
  return doc;
}

export function getCanvasDoc(id) {
  if (!validId(id)) return null;
  const doc = docs.get(String(id));
  if (doc && (!doc.vars || typeof doc.vars !== 'object' || Array.isArray(doc.vars))) doc.vars = {};
  if (doc && (!doc.defs || typeof doc.defs !== 'object' || Array.isArray(doc.defs))) doc.defs = {};
  return doc || null;
}

export function listCanvasDocs() {
  return [...docs.values()].sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
}

export function deleteCanvasDoc(id) {
  const doc = getCanvasDoc(id);
  if (!doc) return false;
  docs.delete(doc.id);
  try { fs.unlinkSync(docFile(doc.id)); } catch { /* ignore */ }
  try { fs.unlinkSync(workspace.safePath(`${PNG_REL_DIR}/${doc.id}.png`)); } catch { /* ignore */ }
  return true;
}

export function setCanvasWidgetId(id, widgetId) {
  const doc = getCanvasDoc(id);
  if (!doc) return null;
  doc.widgetId = String(widgetId || '');
  saveDoc(doc);
  return doc;
}

const VAR_NAME_RE = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

function assertVarName(name) {
  if (!VAR_NAME_RE.test(String(name))) {
    throw new Error(`变量名不合法：${name}（只能包含字母、数字、_、$，且不能以数字开头）`);
  }
}

/** 设置/更新画布变量；value 为 null 时删除该变量 */
export function setCanvasVars(id, patch) {
  const doc = getCanvasDoc(id);
  if (!doc) throw new Error(`画布不存在：${id}`);
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    throw new Error('vars 必须是 { 名称: 值 } 对象');
  }
  let changed = false;
  for (const [key, value] of Object.entries(patch)) {
    assertVarName(key);
    if (value === null || value === undefined) {
      if (Object.prototype.hasOwnProperty.call(doc.vars, key)) {
        delete doc.vars[key];
        changed = true;
      }
      continue;
    }
    if (!['string', 'number', 'boolean'].includes(typeof value)) {
      throw new Error(`变量 ${key} 的值只能是字符串、数字或布尔值`);
    }
    if (doc.vars[key] !== value) {
      doc.vars[key] = value;
      changed = true;
    }
  }
  if (changed) saveDoc(doc);
  return doc;
}

/* ---------- 画布 DSL（.canvas）与图形定义 ---------- */

function resolveCanvasImport(spec, fromFile) {
  const clean = String(spec || '').trim();
  if (!/\.canvas$/i.test(clean)) throw new Error(`import 只支持 .canvas 文件：${spec}`);
  const base = fromFile && !String(fromFile).startsWith('<') ? path.dirname(fromFile) : workspace.WS;
  const candidates = [];
  if (path.isAbsolute(clean)) {
    candidates.push(path.normalize(clean));
  } else {
    candidates.push(path.resolve(base, clean));
    try {
      const rooted = workspace.safePath(clean);
      if (!candidates.includes(rooted)) candidates.push(rooted);
    } catch { /* 越界路径由下方统一报错 */ }
  }
  const abs = candidates.find((p) => fs.existsSync(p));
  if (!abs) throw new Error(`找不到 canvas 文件：${spec}`);
  const rel = path.relative(workspace.WS, abs);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`import 只能引用 workspace 内的 .canvas 文件：${spec}`);
  }
  return abs;
}

/** 编译 DSL 源码（展开 import、转换 def） */
export function compileCanvasSource(source, { filename = '<script>' } = {}) {
  return compileCanvasDsl(source, {
    filename,
    resolveImport: resolveCanvasImport,
    importMath: canvasMathImport,
    readFile: (file) => {
      const text = fs.readFileSync(file, 'utf8');
      if (text.length > MAX_CANVAS_FILE_CHARS) {
        throw new Error(`canvas 文件过大：${path.basename(file)}（最多 ${MAX_CANVAS_FILE_CHARS} 字符）`);
      }
      return text;
    },
  });
}

/** 读取并编译 workspace 内的 .canvas 文件 */
export function compileCanvasFile(file) {
  const abs = resolveCanvasImport(file, '<script>');
  const source = fs.readFileSync(abs, 'utf8');
  if (source.length > MAX_CANVAS_FILE_CHARS) {
    throw new Error(`canvas 文件过大：${path.basename(abs)}（最多 ${MAX_CANVAS_FILE_CHARS} 字符）`);
  }
  return {
    file: path.relative(workspace.WS, abs).replace(/\\/g, '/'),
    code: compileCanvasSource(source, { filename: abs }),
  };
}

function defsSource(doc) {
  const defs = doc?.defs || {};
  return Object.entries(defs)
    .map(([name, def]) => `function ${name}(${def?.params || ''}) {\n${def?.body || ''}\n}`)
    .join('\n');
}

/** 定义/更新一个可复用图形（body 为 DSL 代码）；body 为 null 时删除 */
export function defineCanvasShape(id, { name, params, body } = {}) {
  const doc = getCanvasDoc(id);
  if (!doc) throw new Error(`画布不存在：${id}`);
  const shape = String(name || '').trim();
  if (!/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(shape)) {
    throw new Error(`图形名不合法：${name}（只能包含字母、数字、_、$，且不能以数字开头）`);
  }
  if (body === null || body === undefined || String(body).trim() === '') {
    delete doc.defs[shape];
    saveDoc(doc);
    return { doc, removed: true };
  }
  const raw = String(body);
  if (raw.length > MAX_DEF_BODY_CHARS) {
    throw new Error(`图形定义过长（最多 ${MAX_DEF_BODY_CHARS} 字符）`);
  }
  const argText = Array.isArray(params)
    ? params.map((p) => String(p).trim()).filter(Boolean).join(', ')
    : String(params ?? '').trim().replace(/^\(/, '').replace(/\)$/, '');
  const compiled = compileCanvasSource(raw, { filename: `<def:${shape}>` });
  doc.defs[shape] = { params: argText, body: compiled };
  saveDoc(doc);
  return { doc, def: doc.defs[shape], removed: false };
}

/** 递归替换操作里的 {{变量}} / $变量；完整占位符保留原始类型 */
function resolveVars(value, vars, depth = 0) {
  if (depth > 8) return value;
  if (typeof value === 'string') {
    const exact = value.match(/^\{\{\s*([A-Za-z_$][A-Za-z0-9_$]*)\s*\}\}$|^\$([A-Za-z_$][A-Za-z0-9_$]*)$/);
    if (exact) {
      const key = exact[1] || exact[2];
      if (Object.prototype.hasOwnProperty.call(vars, key)) return vars[key];
      return value;
    }
    return value.replace(/\{\{\s*([A-Za-z_$][A-Za-z0-9_$]*)\s*\}\}|\$([A-Za-z_$][A-Za-z0-9_$]*)/g, (match, a, b) => {
      const key = a || b;
      return Object.prototype.hasOwnProperty.call(vars, key) ? String(vars[key]) : match;
    });
  }
  if (Array.isArray(value)) return value.map((item) => resolveVars(item, vars, depth + 1));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = resolveVars(v, vars, depth + 1);
    return out;
  }
  return value;
}

export function addCanvasOps(id, ops) {
  const doc = getCanvasDoc(id);
  if (!doc) throw new Error(`画布不存在：${id}`);
  const list = Array.isArray(ops) ? ops : [ops];
  if (!list.length) throw new Error('ops 不能为空');
  if (list.length > MAX_OPS_PER_CALL) throw new Error(`单次最多 ${MAX_OPS_PER_CALL} 个操作`);
  if (doc.ops.length + list.length > MAX_OPS_TOTAL) throw new Error('画布操作过多，请新建画布');
  for (let i = 0; i < list.length; i++) {
    const op = list[i];
    if (!op || typeof op !== 'object' || Array.isArray(op)) {
      throw new Error(`第 ${i + 1} 个操作必须是对象，收到：${JSON.stringify(op)}`);
    }
    const name = typeof op.op === 'string' ? op.op.toLowerCase() : '';
    if (!name) {
      throw new Error(
        `第 ${i + 1} 个操作缺少 op 字段。每个操作必须包含 op，可用值：${CANVAS_OPS.join(' / ')}。` +
        `收到：${JSON.stringify(op).slice(0, 300)}`,
      );
    }
    if (!CANVAS_OPS.includes(name)) {
      throw new Error(`第 ${i + 1} 个操作不支持：${op.op}。可用值：${CANVAS_OPS.join(' / ')}`);
    }
    if (name === 'call' || name === 'shape') {
      const target = String(op.name ?? op.shape ?? op.def ?? '').trim();
      if (!target) throw new Error(`第 ${i + 1} 个操作（${name}）需要 name，例如 {"op":"call","name":"apple","args":[100,100]}`);
      if (!doc.defs || !doc.defs[target]) {
        const available = Object.keys(doc.defs || {});
        throw new Error(
          `第 ${i + 1} 个操作调用了未定义图形：${target}。` +
          (available.length ? `当前可用：${available.join(' / ')}` : '请先用 action=def 定义图形。'),
        );
      }
    }
    // 保留 {{变量}} 占位符，渲染时再解析，这样修改变量可以更新已有图形
    const stored = { ...op, op: name };
    // 脚本重放时要知道所属画布，setVar 才能持久化；同时预先编译 DSL
    if (name === 'script') {
      stored.canvasId = doc.id;
      if (!op.compiled) stored.code = compileCanvasSource(stored.code);
    }
    doc.ops.push(stored);
  }
  saveDoc(doc);
  return doc;
}

function fillOrStroke(ctx, op) {
  if (op.fill) {
    ctx.fillStyle = String(op.fill);
    ctx.fill();
  }
  if (op.stroke) {
    ctx.strokeStyle = String(op.stroke);
    ctx.lineWidth = Number(op.lineWidth) || 1;
    if (Array.isArray(op.dash)) ctx.setLineDash(op.dash.map(Number));
    ctx.stroke();
  }
}

function roundRectPath(ctx, x, y, w, h, r) {
  const radius = Math.max(0, Math.min(Number(r) || 0, Math.abs(w) / 2, Math.abs(h) / 2));
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.arcTo(x + w, y, x + w, y + radius, radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.arcTo(x + w, y + h, x + w - radius, y + h, radius);
  ctx.lineTo(x + radius, y + h);
  ctx.arcTo(x, y + h, x, y + h - radius, radius);
  ctx.lineTo(x, y + radius);
  ctx.arcTo(x, y, x + radius, y, radius);
  ctx.closePath();
}

function resolveImagePath(p) {
  const s = String(p || '').trim();
  if (!s) throw new Error('图片路径不能为空');
  return path.isAbsolute(s) ? s : workspace.safePath(s.replace(/^workspace\//, ''));
}

const MAX_IMAGE_BYTES = 40 * 1024 * 1024;
const REMOTE_IMAGE_TTL = 10 * 60 * 1000;
const remoteImageCache = new Map();
const IMAGE_EXT_BY_TYPE = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/bmp': 'bmp',
  'image/svg+xml': 'svg',
  'image/avif': 'avif',
};

function imageExtFromType(type) {
  return IMAGE_EXT_BY_TYPE[String(type || '').split(';')[0].trim().toLowerCase()] || '';
}

function imageNameFromUrl(url) {
  try {
    const u = new URL(url);
    return decodeURIComponent(path.basename(u.pathname)) || 'image';
  } catch {
    return 'image';
  }
}

function cacheRemoteImage(key, value) {
  remoteImageCache.set(key, value);
  if (remoteImageCache.size > 50) {
    const oldest = remoteImageCache.keys().next().value;
    remoteImageCache.delete(oldest);
  }
}

async function fetchRemoteImage(url) {
  const hit = remoteImageCache.get(url);
  if (hit && Date.now() - hit.at < REMOTE_IMAGE_TTL) return hit;
  if (typeof fetch !== 'function') throw new Error('当前 Node 不支持 https 图片下载，请升级到 Node 18+');
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 15000);
  let res;
  try {
    res = await fetch(url, {
      signal: ac.signal,
      redirect: 'follow',
      headers: { 'user-agent': 'ai-latex-studio' },
    });
  } catch (e) {
    throw new Error(`下载图片失败：${url}（${e.name === 'AbortError' ? '超时' : e.message}）`);
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) throw new Error(`下载图片失败：${url}（HTTP ${res.status}）`);
  const type = res.headers.get('content-type') || '';
  const length = Number(res.headers.get('content-length') || 0);
  if (length > MAX_IMAGE_BYTES) throw new Error('外部图片超过 40MB 限制');
  const buffer = Buffer.from(await res.arrayBuffer());
  if (buffer.length > MAX_IMAGE_BYTES) throw new Error('外部图片超过 40MB 限制');
  let urlExt = '';
  try { urlExt = path.extname(new URL(url).pathname).slice(1).toLowerCase(); } catch { /* ignore */ }
  const ext = imageExtFromType(type) || urlExt || 'png';
  if (type && !type.startsWith('image/') && !imageExtFromType(type)) {
    throw new Error(`链接不是图片：${url}（Content-Type: ${type}）`);
  }
  const value = { buffer, ext, size: buffer.length, at: Date.now(), name: imageNameFromUrl(url) };
  cacheRemoteImage(url, value);
  return value;
}

function readDataImage(dataUri) {
  const m = /^data:(image\/[a-z0-9.+-]+);base64,([\s\S]+)$/i.exec(dataUri);
  if (!m) throw new Error('data URI 只支持 data:image/...;base64,...');
  const key = `data:${crypto.createHash('sha1').update(dataUri).digest('hex')}`;
  const hit = remoteImageCache.get(key);
  if (hit && Date.now() - hit.at < REMOTE_IMAGE_TTL) return hit;
  const buffer = Buffer.from(m[2].replace(/\s+/g, ''), 'base64');
  if (!buffer.length) throw new Error('data URI 图片为空');
  if (buffer.length > MAX_IMAGE_BYTES) throw new Error('data URI 图片超过 40MB 限制');
  const ext = imageExtFromType(m[1]) || 'png';
  const value = { buffer, ext, size: buffer.length, at: Date.now(), name: `image.${ext}` };
  cacheRemoteImage(key, value);
  return value;
}

/** 读取图片：workspace 路径、本机绝对路径、http(s) URL 或 data URI */
async function readImageBuffer(p) {
  const s = String(p || '').trim();
  if (!s) throw new Error('图片路径不能为空');
  if (/^https?:\/\//i.test(s) || /^data:image\//i.test(s)) {
    const remote = /^data:/i.test(s) ? readDataImage(s) : await fetchRemoteImage(s);
    return { abs: s, buffer: remote.buffer, size: remote.size, ext: remote.ext, name: remote.name, remote: true };
  }
  const abs = resolveImagePath(s);
  if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) throw new Error(`图片不存在：${p}`);
  const st = fs.statSync(abs);
  if (st.size > MAX_IMAGE_BYTES) throw new Error('图片超过 40MB 限制');
  const ext = (path.extname(abs).slice(1) || 'png').toLowerCase();
  return { abs, buffer: fs.readFileSync(abs), size: st.size, ext, name: path.basename(abs), remote: false };
}

/** 解析 polygon / polyline 的 points：[[x,y],...] 或 [{x,y},...] */
function readPoints(op, opName) {
  const raw = op.points ?? op.pts;
  if (!Array.isArray(raw) || raw.length < 2) {
    throw new Error(`${opName} 操作需要 points 数组（至少 2 个点），如 [[x,y],[x,y],...]`);
  }
  return raw.map((p, i) => {
    if (Array.isArray(p)) return { x: Number(p[0]) || 0, y: Number(p[1]) || 0 };
    if (p && typeof p === 'object') return { x: Number(p.x) || 0, y: Number(p.y) || 0 };
    throw new Error(`${opName} 第 ${i + 1} 个点格式错误，应为 [x,y] 或 {x,y}`);
  });
}

function plotFrame(ctx, op) {
  const cw = ctx.canvas.width;
  const ch = ctx.canvas.height;
  const x = Number(op.x ?? op.left ?? 40) || 0;
  const y = Number(op.y ?? op.top ?? 40) || 0;
  const w = Number(op.w ?? op.width ?? Math.max(1, cw - 80)) || 0;
  const h = Number(op.h ?? op.height ?? Math.max(1, ch - 80)) || 0;
  if (w <= 0 || h <= 0) throw new Error('函数绘图的区域 w/h 必须大于 0');
  return { x, y, w, h };
}

function plotRange(op, seriesList, name) {
  const vals = [];
  for (const s of seriesList) {
    for (const p of s.points) if (Number.isFinite(p.y)) vals.push(p.y);
  }
  if (!vals.length) {
    const expr = op.expression ? `expression: ${op.expression}，` : '';
    throw new Error(`${name} 没有产生有效数值（${expr}请检查自变量是否为 x、定义域是否有效）`);
  }
  let ymin = Number(op.ymin);
  let ymax = Number(op.ymax);
  if (!Number.isFinite(ymin)) ymin = Math.min(...vals);
  if (!Number.isFinite(ymax)) ymax = Math.max(...vals);
  if (!(ymax > ymin)) {
    ymin -= 1;
    ymax += 1;
  } else if (!Number.isFinite(Number(op.ymin)) || !Number.isFinite(Number(op.ymax))) {
    const pad = (ymax - ymin) * 0.06;
    if (!Number.isFinite(Number(op.ymin))) ymin -= pad;
    if (!Number.isFinite(Number(op.ymax))) ymax += pad;
  }
  if (!(ymax > ymin)) throw new Error(`${name} 需要 ymax 大于 ymin`);
  return { ymin, ymax };
}

function drawSeries(ctx, seriesList, { frame, xmin, xmax, ymin, ymax }) {
  const sx = (xv) => frame.x + ((xv - xmin) / (xmax - xmin)) * frame.w;
  const sy = (yv) => frame.y + frame.h - ((yv - ymin) / (ymax - ymin)) * frame.h;
  ctx.save();
  ctx.beginPath();
  ctx.rect(frame.x, frame.y, frame.w, frame.h);
  ctx.clip();
  for (const s of seriesList) {
    ctx.beginPath();
    let started = false;
    for (const p of s.points) {
      if (!Number.isFinite(p.y)) {
        started = false;
        continue;
      }
      const px = sx(p.x);
      const py = sy(p.y);
      if (!started) {
        ctx.moveTo(px, py);
        started = true;
      } else {
        ctx.lineTo(px, py);
      }
    }
    ctx.strokeStyle = String(s.stroke || PLOT_COLORS[0]);
    ctx.lineWidth = Number(s.lineWidth) || 2;
    ctx.setLineDash(Array.isArray(s.dash) ? s.dash.map(Number) : []);
    ctx.stroke();
  }
  ctx.restore();
}

/** 画布内可用的绘图助手，供 script 操作 / 直接 JS 使用。
 *  record 不为空时进入“录制”模式：只收集原始 op，不真正绘制，用于把循环结果缓存成可重放的 op 列表。 */
export function createCanvasHelpers(ctx, n, vars = {}, defs = {}, canvasId = '', record = null) {
  const canvas = ctx.canvas;
  const draw = (op) => {
    if (record) {
      record.push(op);
      return undefined;
    }
    return applyOp(ctx, op, n, vars, defs, canvasId);
  };
  const api = {
    ctx,
    canvas,
    width: canvas.width,
    height: canvas.height,
    font: DEFAULT_FONT,
    op: draw,
    clear: () => draw({ op: 'clear' }),
    background: (color) => draw({ op: 'background', color }),
    rect: (x, y, w, h, opts) => draw({ op: 'rect', x, y, w, h, ...(opts || {}) }),
    circle: (x, y, r, opts) => draw({ op: 'circle', x, y, r, ...(opts || {}) }),
    ellipse: (x, y, w, h, opts) => draw({ op: 'ellipse', x, y, w, h, ...(opts || {}) }),
    line: (x1, y1, x2, y2, opts) => draw({ op: 'line', x: x1, y: y1, x2, y2, ...(opts || {}) }),
    bezier: (...args) => {
      if (Array.isArray(args[0])) return draw({ op: 'bezier', points: args[0], ...(args[1] || {}) });
      const [x1, y1, c1x, c1y, c2x, c2y, x2, y2, opts] = args;
      return draw({ op: 'bezier', x1, y1, c1x, c1y, c2x, c2y, x2, y2, ...(opts || {}) });
    },
    spline: (points, opts) => draw({ op: 'spline', points, ...(opts || {}) }),
    curve: (points, opts) => draw({ op: 'spline', points, ...(opts || {}) }),
    polygon: (points, opts) => draw({ op: 'polygon', points, ...(opts || {}) }),
    polyline: (points, opts) => draw({ op: 'polyline', points, ...(opts || {}) }),
    arc: (x, y, r, start, end, opts) => (
      start && typeof start === 'object'
        ? draw({ op: 'arc', x, y, r, ...start })
        : draw({ op: 'arc', x, y, r, start, end, ...(opts || {}) })
    ),
    star: (x, y, outerR, opts) => draw({ op: 'star', x, y, outerR, ...(opts || {}) }),
    plot: (expression, opts) => draw({ op: 'plot', expression, ...(opts || {}) }),
    implicit: (expression, opts) => draw({ op: 'implicit', expression, ...(opts || {}) }),
    text: (text, x, y, opts) => draw({ op: 'text', text, x, y, ...(opts || {}) }),
    path: (d, opts) => draw({ op: 'path', d, ...(opts || {}) }),
    image: (p, x, y, w, h) => draw({ op: 'image', path: p, x, y, w, h }),
    call: (name, ...args) => draw({ op: 'call', name, args }),
    loadImage: async (p) => {
      const { buffer } = await readImageBuffer(p);
      return n.loadImage(buffer);
    },
  };
  return api;
}

/** 执行画布 JS（可 await；ctx / canvas / ore 均可直接使用） */
export async function runCanvasScript(ctx, code, { canvasId, native: nativeModule, compiled = false, scope = {}, record = null } = {}) {
  const n = nativeModule || await getBackend();
  ensureFonts(n);
  const src = String(code || '').trim();
  if (!src) throw new Error('js 不能为空');
  if (src.length > MAX_SCRIPT_CHARS) throw new Error(`js 过长（最多 ${MAX_SCRIPT_CHARS} 字符）`);
  const doc = canvasId ? getCanvasDoc(canvasId) : null;
  const vars = doc ? doc.vars : {};
  const defs = doc ? doc.defs : {};
  const setVar = (name, value) => {
    assertVarName(name);
    if (value !== null && value !== undefined && !['string', 'number', 'boolean'].includes(typeof value)) {
      throw new Error(`变量 ${name} 的值只能是字符串、数字或布尔值`);
    }
    if (doc) return setCanvasVars(doc.id, { [name]: value });
    if (value === null || value === undefined) delete vars[name];
    else vars[name] = value;
    return null;
  };
  const getVar = (name) => vars[String(name)];
  const helpers = createCanvasHelpers(ctx, n, vars, defs, canvasId || '', record);
  helpers.vars = vars;
  helpers.setVar = setVar;
  helpers.getVar = getVar;
  // draw 既可当函数调用 draw(op)，也可当命名空间使用 draw.line(...)
  const draw = (op) => helpers.op(op);
  for (const [key, value] of Object.entries(helpers)) {
    if (typeof value === 'function') draw[key] = value;
  }
  const sandbox = {
    ...vars,
    ...scope,
    console,
    Math,
    Date,
    JSON,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Promise,
    width: ctx.canvas.width,
    height: ctx.canvas.height,
    ctx,
    canvas: ctx.canvas,
    ore: helpers,
    canvasId: canvasId || '',
    __mathCall: callMathModuleFunction,
    vars,
    setVar,
    getVar,
    // 图形函数：可直接调用，无需 ore 前缀
    rect: helpers.rect,
    circle: helpers.circle,
    ellipse: helpers.ellipse,
    line: helpers.line,
    bezier: helpers.bezier,
    spline: helpers.spline,
    curve: helpers.curve,
    polygon: helpers.polygon,
    polyline: helpers.polyline,
    arc: helpers.arc,
    star: helpers.star,
    plot: helpers.plot,
    implicit: helpers.implicit,
    text: helpers.text,
    path: helpers.path,
    image: helpers.image,
    clear: helpers.clear,
    background: helpers.background,
    call: helpers.call,
    draw,
    loadImage: helpers.loadImage,
  };
  sandbox.globalThis = sandbox;
  const context = vm.createContext(sandbox);
  const prelude = defsSource(doc);
  const body = compiled ? src : compileCanvasSource(src);
  const full = prelude ? `${prelude}\n${body}` : body;
  const fn = vm.runInContext(
    `(async function () {\n${full}\n})`,
    context,
    { timeout: 5000, filename: 'canvas-script.js' },
  );
  return fn();
}

/** 无 Path2D 的后端（node-canvas）用：把 SVG path 数据直接画到 ctx 当前路径 */
function traceSvgPath(ctx, d) {
  const tokens = String(d || '').match(/[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+)(?:[eE][-+]?\d+)?/g) || [];
  if (!tokens.length) throw new Error('path 的 d 为空');
  let i = 0;
  let cmd = '';
  let rel = false;
  let x = 0;
  let y = 0;
  let sx = 0;
  let sy = 0;
  let prevC = null;
  let prevQ = null;
  const num = () => {
    const v = Number(tokens[i++]);
    if (!Number.isFinite(v)) throw new Error('path 数字格式错误');
    return v;
  };
  const pt = (px, py) => (rel ? { x: x + px, y: y + py } : { x: px, y: py });

  ctx.beginPath();
  while (i < tokens.length) {
    if (/^[a-zA-Z]$/.test(tokens[i])) {
      cmd = tokens[i++];
      rel = cmd === cmd.toLowerCase();
    }
    if (!cmd) throw new Error('path 缺少命令');
    const c = cmd.toUpperCase();
    if (c === 'Z') {
      ctx.closePath();
      x = sx;
      y = sy;
      prevC = null;
      prevQ = null;
      continue;
    }
    if (c === 'M') {
      const p = pt(num(), num());
      ctx.moveTo(p.x, p.y);
      x = p.x;
      y = p.y;
      sx = x;
      sy = y;
      prevC = null;
      prevQ = null;
      cmd = rel ? 'l' : 'L';
      continue;
    }
    if (c === 'L') {
      const p = pt(num(), num());
      ctx.lineTo(p.x, p.y);
      x = p.x;
      y = p.y;
      prevC = null;
      prevQ = null;
      continue;
    }
    if (c === 'H') {
      const nx = rel ? x + num() : num();
      ctx.lineTo(nx, y);
      x = nx;
      prevC = null;
      prevQ = null;
      continue;
    }
    if (c === 'V') {
      const ny = rel ? y + num() : num();
      ctx.lineTo(x, ny);
      y = ny;
      prevC = null;
      prevQ = null;
      continue;
    }
    if (c === 'C') {
      const c1 = pt(num(), num());
      const c2 = pt(num(), num());
      const p = pt(num(), num());
      ctx.bezierCurveTo(c1.x, c1.y, c2.x, c2.y, p.x, p.y);
      prevC = c2;
      prevQ = null;
      x = p.x;
      y = p.y;
      continue;
    }
    if (c === 'S') {
      const c1 = prevC ? { x: 2 * x - prevC.x, y: 2 * y - prevC.y } : { x, y };
      const c2 = pt(num(), num());
      const p = pt(num(), num());
      ctx.bezierCurveTo(c1.x, c1.y, c2.x, c2.y, p.x, p.y);
      prevC = c2;
      prevQ = null;
      x = p.x;
      y = p.y;
      continue;
    }
    if (c === 'Q') {
      const c1 = pt(num(), num());
      const p = pt(num(), num());
      ctx.quadraticCurveTo(c1.x, c1.y, p.x, p.y);
      prevQ = c1;
      prevC = null;
      x = p.x;
      y = p.y;
      continue;
    }
    if (c === 'T') {
      const c1 = prevQ ? { x: 2 * x - prevQ.x, y: 2 * y - prevQ.y } : { x, y };
      const p = pt(num(), num());
      ctx.quadraticCurveTo(c1.x, c1.y, p.x, p.y);
      prevQ = c1;
      prevC = null;
      x = p.x;
      y = p.y;
      continue;
    }
    if (c === 'A') {
      let rx = Math.abs(num());
      const ry = Math.abs(num());
      const rot = num();
      const largeArc = num() ? 1 : 0;
      const sweep = num() ? 1 : 0;
      const p = pt(num(), num());
      if (!rx || !ry) {
        ctx.lineTo(p.x, p.y);
      } else {
        if (Math.abs(rx - ry) > 1e-6 || Math.abs(rot % 360) > 1e-6) {
          throw new Error('当前画布后端不支持椭圆/旋转 arc，请改用 C/Q 路径');
        }
        const dx = (x - p.x) / 2;
        const dy = (y - p.y) / 2;
        const dist2 = dx * dx + dy * dy;
        if (dist2 > rx * rx) rx = Math.sqrt(dist2);
        const mx = (x + p.x) / 2;
        const my = (y + p.y) / 2;
        const h = Math.sqrt(Math.max(0, rx * rx - dist2));
        const len = Math.sqrt(dist2) * 2;
        const sign = largeArc === sweep ? -1 : 1;
        const cx = mx + (len ? sign * h * (-(p.y - y) / len) : 0);
        const cy = my + (len ? sign * h * ((p.x - x) / len) : 0);
        let a0 = Math.atan2(y - cy, x - cx);
        let a1 = Math.atan2(p.y - cy, p.x - cx);
        let da = a1 - a0;
        if (!sweep && da > 0) da -= Math.PI * 2;
        if (sweep && da < 0) da += Math.PI * 2;
        ctx.arc(cx, cy, rx, a0, a0 + da, !sweep);
      }
      x = p.x;
      y = p.y;
      prevC = null;
      prevQ = null;
      continue;
    }
    throw new Error(`不支持的 path 命令：${cmd}`);
  }
}

async function applyOp(ctx, op, n, vars = {}, defs = {}, canvasId = '') {
  // 渲染时解析变量；脚本代码保持原样
  if (op && op.op !== 'script') op = resolveVars(op, vars);
  const alpha = op.alpha === undefined ? 1 : Math.max(0, Math.min(1, Number(op.alpha) || 0));
  ctx.save();
  ctx.globalAlpha = alpha;
  const x = Number(op.x) || 0;
  const y = Number(op.y) || 0;
  switch (String(op.op || '').toLowerCase()) {
    case 'clear':
      ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
      break;
    case 'background':
      ctx.fillStyle = String(op.color || op.fill || '#ffffff');
      ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
      break;
    case 'rect': {
      const w = Number(op.w ?? op.width) || 0;
      const h = Number(op.h ?? op.height) || 0;
      if (op.radius) roundRectPath(ctx, x, y, w, h, op.radius);
      else { ctx.beginPath(); ctx.rect(x, y, w, h); }
      fillOrStroke(ctx, op);
      break;
    }
    case 'circle': {
      ctx.beginPath();
      ctx.arc(x, y, Math.max(0, Number(op.r ?? op.radius) || 0), 0, Math.PI * 2);
      fillOrStroke(ctx, op);
      break;
    }
    case 'ellipse': {
      const hasRadii = op.rx !== undefined || op.ry !== undefined;
      const w = Number(op.w ?? op.width) || 0;
      const h = Number(op.h ?? op.height) || 0;
      const rx = Math.abs(Number(op.rx ?? (op.r !== undefined ? op.r : w / 2)) || 0);
      const ry = Math.abs(Number(op.ry ?? (op.r !== undefined ? op.r : h / 2)) || 0);
      const cx = Number(op.cx ?? (hasRadii ? x : x + w / 2)) || 0;
      const cy = Number(op.cy ?? (hasRadii ? y : y + h / 2)) || 0;
      if (!rx || !ry) throw new Error('ellipse 操作需要 w/h（或 rx/ry）大于 0');
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, ry, Number(op.rotation) || 0, 0, Math.PI * 2);
      fillOrStroke(ctx, op);
      break;
    }
    case 'polygon':
    case 'polyline': {
      const name = String(op.op).toLowerCase();
      const pts = readPoints(op, name);
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
      if (name === 'polygon' || op.close) ctx.closePath();
      fillOrStroke(ctx, op);
      break;
    }
    case 'arc': {
      const r = Math.abs(Number(op.r ?? op.radius) || 0);
      if (!r) throw new Error('arc 操作需要 r 大于 0');
      const start = Number(op.start ?? op.startAngle ?? 0);
      const end = Number(op.end ?? op.endAngle ?? Math.PI * 2);
      ctx.beginPath();
      if (op.pie) ctx.moveTo(x, y);
      ctx.arc(x, y, r, start, end, Boolean(op.anticlockwise ?? op.counterclockwise));
      if (op.pie) ctx.closePath();
      fillOrStroke(ctx, op);
      break;
    }
    case 'star': {
      const points = Math.max(3, Math.floor(Number(op.points ?? op.spikes) || 5));
      const outerR = Math.abs(Number(op.outerR ?? op.r ?? op.outerRadius) || 0);
      if (!outerR) throw new Error('star 操作需要 outerR 大于 0');
      const innerR = Math.abs(Number(op.innerR ?? op.r2 ?? op.innerRadius) || outerR * 0.45);
      const rotation = Number(op.rotation) || -Math.PI / 2;
      ctx.beginPath();
      for (let i = 0; i < points * 2; i++) {
        const rr = i % 2 === 0 ? outerR : innerR;
        const a = rotation + (i * Math.PI) / points;
        const px = x + rr * Math.cos(a);
        const py = y + rr * Math.sin(a);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      fillOrStroke(ctx, op);
      break;
    }
    case 'plot': {
      const frame = plotFrame(ctx, op);
      const xmin = Number(op.xmin ?? op.from ?? -10);
      const xmax = Number(op.xmax ?? op.to ?? 10);
      if (!(xmax > xmin)) throw new Error('plot 需要 xmax 大于 xmin');
      const samples = Math.min(5000, Math.max(2, Math.floor(Number(op.samples ?? 400) || 400)));
      const variable = String(op.variable || 'x');
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(variable)) throw new Error(`自变量名不合法：${variable}`);
      const defs = Array.isArray(op.curves) && op.curves.length ? op.curves : [op];
      const colors = Array.isArray(op.colors) ? op.colors : [];
      const probes = [0, 0.25, 0.5, 0.75, 1].map((t) => xmin + (xmax - xmin) * t);
      const seriesList = defs.map((def, idx) => {
        const raw = String(def.expression ?? def.expr ?? def.f ?? def.formula ?? op.expression ?? '').trim();
        if (!raw) throw new Error('plot 操作需要 expression，例如 "sin(x)"');
        const expr = raw.replace(/^\s*y\s*=\s*/i, '');
        const evaluator = createNumericEvaluator(expr, { variable, probes });
        const points = [];
        for (let i = 0; i < samples; i++) {
          const xv = xmin + ((xmax - xmin) * i) / (samples - 1);
          let yv;
          try { yv = evaluator.evaluate({ [variable]: xv }); } catch { yv = NaN; }
          points.push({ x: xv, y: yv });
        }
        return {
          points,
          stroke: def.stroke || def.color || colors[idx] || PLOT_COLORS[idx % PLOT_COLORS.length],
          lineWidth: def.lineWidth ?? op.lineWidth,
          dash: def.dash ?? op.dash,
        };
      });
      const { ymin, ymax } = plotRange(op, seriesList, 'plot');
      drawSeries(ctx, seriesList, { frame, xmin, xmax, ymin, ymax });
      break;
    }
    case 'implicit': {
      const frame = plotFrame(ctx, op);
      const equation = String(op.expression ?? op.equation ?? op.expr ?? '').trim();
      if (!equation) throw new Error('implicit 操作需要 expression/equation，例如 "x^2+y^2=1"');
      const variable = String(op.variable || 'y');
      if (variable !== 'y') throw new Error('implicit 目前只支持解出 y（variable 固定为 y）');
      const xmin = Number(op.xmin ?? op.from ?? -10);
      const xmax = Number(op.xmax ?? op.to ?? 10);
      if (!(xmax > xmin)) throw new Error('implicit 需要 xmax 大于 xmin');
      const samples = Math.min(5000, Math.max(2, Math.floor(Number(op.samples ?? 300) || 300)));
      const branches = solveForVariable(equation, variable);
      const colors = Array.isArray(op.colors) ? op.colors : [];
      const probes = [0, 0.25, 0.5, 0.75, 1].map((t) => xmin + (xmax - xmin) * t);
      const seriesList = branches.map((expr, idx) => {
        const evaluator = createNumericEvaluator(expr, { probes });
        const points = [];
        for (let i = 0; i < samples; i++) {
          const xv = xmin + ((xmax - xmin) * i) / (samples - 1);
          let yv;
          try { yv = evaluator.evaluate({ x: xv }); } catch { yv = NaN; }
          points.push({ x: xv, y: yv });
        }
        return {
          points,
          stroke: colors[idx] || op.stroke || op.color || PLOT_COLORS[idx % PLOT_COLORS.length],
          lineWidth: op.lineWidth,
          dash: op.dash,
        };
      });
      const { ymin, ymax } = plotRange(op, seriesList, 'implicit');
      drawSeries(ctx, seriesList, { frame, xmin, xmax, ymin, ymax });
      break;
    }
    case 'line': {
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(Number(op.x2) || 0, Number(op.y2) || 0);
      ctx.strokeStyle = String(op.stroke || op.color || '#000000');
      ctx.lineWidth = Number(op.lineWidth) || 1;
      if (Array.isArray(op.dash)) ctx.setLineDash(op.dash.map(Number));
      ctx.stroke();
      break;
    }
    case 'bezier': {
      const pts = Array.isArray(op.points ?? op.pts)
        ? readPoints(op, 'bezier')
        : [
          { x: Number(op.x1 ?? x) || 0, y: Number(op.y1 ?? y) || 0 },
          { x: Number(op.c1x) || 0, y: Number(op.c1y) || 0 },
          { x: Number(op.c2x) || 0, y: Number(op.c2y) || 0 },
          { x: Number(op.x2) || 0, y: Number(op.y2) || 0 },
        ];
      if (pts.length !== 4) throw new Error('bezier 操作需要 4 个点：起点、控制点1、控制点2、终点');
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      ctx.bezierCurveTo(pts[1].x, pts[1].y, pts[2].x, pts[2].y, pts[3].x, pts[3].y);
      fillOrStroke(ctx, op);
      break;
    }
    case 'spline':
    case 'curve': {
      const pts = readPoints(op, op.op);
      const closed = Boolean(op.closed);
      const tension = op.tension === undefined ? 1 : Number(op.tension) || 0;
      const at = (i) => {
        const n2 = pts.length;
        if (closed) return pts[((i % n2) + n2) % n2];
        return pts[Math.max(0, Math.min(n2 - 1, i))];
      };
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      const segments = closed ? pts.length : pts.length - 1;
      for (let i = 0; i < segments; i++) {
        const p0 = at(i - 1);
        const p1 = at(i);
        const p2 = at(i + 1);
        const p3 = at(i + 2);
        if (pts.length === 2 && !closed) {
          ctx.lineTo(p2.x, p2.y);
          continue;
        }
        const c1x = p1.x + ((p2.x - p0.x) / 6) * tension;
        const c1y = p1.y + ((p2.y - p0.y) / 6) * tension;
        const c2x = p2.x - ((p3.x - p1.x) / 6) * tension;
        const c2y = p2.y - ((p3.y - p1.y) / 6) * tension;
        ctx.bezierCurveTo(c1x, c1y, c2x, c2y, p2.x, p2.y);
      }
      if (closed) ctx.closePath();
      fillOrStroke(ctx, op);
      break;
    }
    case 'path': {
      if (!op.d) throw new Error('path 操作需要 d');
      if (n.Path2D) {
        const p = new n.Path2D(String(op.d));
        if (op.fill) { ctx.fillStyle = String(op.fill); ctx.fill(p); }
        if (op.stroke) {
          ctx.strokeStyle = String(op.stroke);
          ctx.lineWidth = Number(op.lineWidth) || 1;
          ctx.stroke(p);
        }
      } else {
        traceSvgPath(ctx, op.d);
        fillOrStroke(ctx, op);
      }
      break;
    }
    case 'text': {
      const size = Math.max(1, Number(op.size) || 24);
      const family = String(op.font || DEFAULT_FONT);
      const weight = op.weight ? `${op.weight} ` : '';
      ctx.font = `${weight}${size}px "${family}"`;
      ctx.fillStyle = String(op.color || op.fill || '#111111');
      ctx.textAlign = ['left', 'right', 'center', 'start', 'end'].includes(op.align) ? op.align : 'left';
      ctx.textBaseline = ['top', 'middle', 'bottom', 'alphabetic', 'hanging', 'ideographic'].includes(op.baseline) ? op.baseline : 'alphabetic';
      if (op.maxWidth) ctx.fillText(String(op.text ?? ''), x, y, Number(op.maxWidth));
      else ctx.fillText(String(op.text ?? ''), x, y);
      break;
    }
    case 'image': {
      const { buffer } = await readImageBuffer(op.path);
      const img = await n.loadImage(buffer);
      const w = Number(op.w ?? op.width) || img.width;
      const h = Number(op.h ?? op.height) || img.height;
      ctx.drawImage(img, x, y, w, h);
      break;
    }
    case 'call':
    case 'shape': {
      const shapeName = String(op.name ?? op.shape ?? op.def ?? '').trim();
      if (!shapeName) throw new Error(`${op.op} 操作需要 name，例如 {"op":"call","name":"apple","args":[100,100,1]}`);
      const def = defs[shapeName];
      if (!def) {
        const available = Object.keys(defs);
        throw new Error(
          `未定义图形：${shapeName}。先用 action=def 定义，或在脚本里使用 def ${shapeName}(...) { ... }。` +
          (available.length ? `当前可用：${available.join(' / ')}` : '当前画布还没有定义图形。'),
        );
      }
      const args = Array.isArray(op.args) ? op.args : [];
      const src = `function __canvasDef(${def.params || ''}) {\n${def.body || ''}\n}\n__canvasDef(...__args);`;
      await runCanvasScript(ctx, src, {
        canvasId,
        native: n,
        compiled: true,
        scope: { __args: args },
      });
      break;
    }
    case 'script': {
      const scriptId = op.canvasId || canvasId;
      const source = String(op.code || '');
      // 循环 JIT：录制一次，后续渲染直接重放；依赖 ctx/canvas 直绘、随机/时间的脚本保持原样重跑
      if (!JIT_SKIP_RE.test(source)) {
        const sig = `${JSON.stringify(vars)}\u0000${JSON.stringify(defs)}`;
        let cached = scriptJitCache.get(op);
        if (!cached || cached.sig !== sig) {
          const rec = [];
          await runCanvasScript(ctx, source, {
            canvasId: scriptId,
            native: n,
            compiled: true,
            record: rec,
          });
          if (rec.length > JIT_MAX_OPS) {
            // 生成的操作过多：本次仍按录制结果绘制，但下次改为直接执行脚本，避免占用过多内存
            scriptJitCache.set(op, { sig, big: true });
            for (const sub of rec) await applyOp(ctx, sub, n, vars, defs, scriptId);
            break;
          }
          cached = { sig, ops: rec };
          scriptJitCache.set(op, cached);
        }
        if (cached.big) {
          await runCanvasScript(ctx, source, { canvasId: scriptId, native: n, compiled: true });
          break;
        }
        for (const sub of cached.ops) await applyOp(ctx, sub, n, vars, defs, scriptId);
        break;
      }
      await runCanvasScript(ctx, source, { canvasId: scriptId, native: n, compiled: true });
      break;
    }
    default:
      throw new Error(
        `不支持的操作：${op.op === undefined ? '（缺少 op 字段）' : op.op}。可用值：${CANVAS_OPS.join(' / ')}`,
      );
  }
  ctx.restore();
}

/** 渲染画布为 PNG / JPEG / WebP buffer */
export async function renderCanvasPng(id, { format = 'png' } = {}) {
  const n = await getBackend();
  ensureFonts(n);
  const doc = getCanvasDoc(id);
  if (!doc) throw new Error(`画布不存在：${id}`);
  const canvas = n.createCanvas(doc.width, doc.height);
  const ctx = canvas.getContext('2d');
  if (doc.background && String(doc.background) !== 'transparent') {
    ctx.fillStyle = String(doc.background);
    ctx.fillRect(0, 0, doc.width, doc.height);
  }
  for (const op of doc.ops) await applyOp(ctx, op, n, doc.vars, doc.defs, doc.id);
  const fmt = ['png', 'jpeg', 'webp', 'avif'].includes(String(format).toLowerCase())
    ? String(format).toLowerCase()
    : 'png';
  return n.encode(canvas, fmt);
}

/** 把画布保存为 workspace 内的图片文件（按扩展名决定格式） */
export async function saveCanvasImage(id, relPath) {
  const doc = getCanvasDoc(id);
  if (!doc) throw new Error(`画布不存在：${id}`);
  const rel = String(relPath || `canvas/${id}.png`).trim().replace(/^workspace\//, '');
  const ext = (path.extname(rel).slice(1) || 'png').toLowerCase();
  const requested = ext === 'jpg' ? 'jpeg' : ext;
  const format = ['png', 'jpeg', 'webp', 'avif'].includes(requested) ? requested : 'png';
  const buf = await renderCanvasPng(id, { format });
  const abs = workspace.safePath(rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, buf);
  return {
    rel,
    size: buf.length,
    format,
    buffer: buf,
    url: `/api/workspace/raw?path=${encodeURIComponent(rel)}`,
  };
}

/** 读取图片（workspace / 绝对路径 / http(s) / data URI），可选等比缩小 */
export async function readLocalImage(p, { maxWidth } = {}) {
  const { abs, buffer, size, ext: srcExt, name, remote } = await readImageBuffer(p);
  const ext = (srcExt || path.extname(abs).slice(1) || 'png').toLowerCase();
  if (ext === 'svg' || buffer.slice(0, 400).toString('utf8').includes('<svg')) {
    return { abs, ext: 'svg', size, width: 0, height: 0, buffer, name, remote };
  }
  const n = await getBackend();
  const img = await n.loadImage(buffer);
  let out = buffer;
  let outExt = ext;
  let width = img.width;
  let height = img.height;
  const limit = Number(maxWidth) || 0;
  if (limit > 0 && width > limit) {
    width = Math.max(1, Math.round(limit));
    height = Math.max(1, Math.round((img.height * width) / img.width));
    const c = n.createCanvas(width, height);
    c.getContext('2d').drawImage(img, 0, 0, width, height);
    out = await n.encode(c, 'png');
    outExt = 'png';
  }
  return { abs, ext: outExt, size: out.length, width, height, buffer: out, name, remote };
}

export function publicCanvas(doc) {
  if (!doc) return null;
  return {
    id: doc.id,
    width: doc.width,
    height: doc.height,
    background: doc.background,
    ops: doc.ops.length,
    vars: { ...(doc.vars || {}) },
    defs: Object.keys(doc.defs || {}),
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
    imageUrl: `/api/canvas/${doc.id}/image`,
    path: `${PNG_REL_DIR}/${doc.id}.png`,
  };
}
