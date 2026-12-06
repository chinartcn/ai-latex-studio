import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createCanvas, GlobalFonts, loadImage, Path2D } from '@napi-rs/canvas';
import { PATHS } from './config.js';
import * as workspace from './workspace.js';

/* 服务端画布：@napi-rs/canvas 渲染，画布以 JSON 操作序列持久化，
   可先创建空画布，之后多次追加绘制，最后输出 PNG。默认字体为内置 Minecraft。 */

const DIR = path.join(PATHS.data, 'canvases');
const MAX_SIZE = 2048;
const MIN_SIZE = 32;
const MAX_OPS_PER_CALL = 200;
const MAX_OPS_TOTAL = 5000;
export const DEFAULT_FONT = 'Minecraft';
const PNG_REL_DIR = 'canvas';

let fontsReady = false;

export function ensureFonts() {
  if (fontsReady) return;
  const dir = path.join(PATHS.root, 'vendor', 'oreui', 'assets', 'fonts');
  const list = [
    ['minecraft-regular.woff2', 'Minecraft'],
    ['minecraft-ten.woff2', 'Minecraft Ten'],
  ];
  for (const [file, family] of list) {
    try { GlobalFonts.registerFromPath(path.join(dir, file), family); } catch { /* 字体缺失时用系统字体 */ }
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
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  docs.set(doc.id, doc);
  saveDoc(doc);
  return doc;
}

export function getCanvasDoc(id) {
  if (!validId(id)) return null;
  return docs.get(String(id)) || null;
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

export function addCanvasOps(id, ops) {
  ensureFonts();
  const doc = getCanvasDoc(id);
  if (!doc) throw new Error(`画布不存在：${id}`);
  const list = Array.isArray(ops) ? ops : [ops];
  if (!list.length) throw new Error('ops 不能为空');
  if (list.length > MAX_OPS_PER_CALL) throw new Error(`单次最多 ${MAX_OPS_PER_CALL} 个操作`);
  if (doc.ops.length + list.length > MAX_OPS_TOTAL) throw new Error('画布操作过多，请新建画布');
  for (const op of list) {
    if (!op || typeof op !== 'object' || Array.isArray(op)) throw new Error('每个操作必须是对象');
    doc.ops.push(op);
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

async function applyOp(ctx, op) {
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
    case 'path': {
      if (!op.d) throw new Error('path 操作需要 d');
      const p = new Path2D(String(op.d));
      if (op.fill) { ctx.fillStyle = String(op.fill); ctx.fill(p); }
      if (op.stroke) {
        ctx.strokeStyle = String(op.stroke);
        ctx.lineWidth = Number(op.lineWidth) || 1;
        ctx.stroke(p);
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
      const rel = String(op.path || '').replace(/^workspace\//, '');
      if (!rel) throw new Error('image 操作需要 path（workspace 内图片）');
      const abs = workspace.safePath(rel);
      if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) throw new Error(`图片不存在：${rel}`);
      const img = await loadImage(fs.readFileSync(abs));
      const w = Number(op.w ?? op.width) || img.width;
      const h = Number(op.h ?? op.height) || img.height;
      ctx.drawImage(img, x, y, w, h);
      break;
    }
    default:
      throw new Error(`不支持的操作：${op.op}`);
  }
  ctx.restore();
}

/** 渲染画布为 PNG buffer */
export async function renderCanvasPng(id) {
  ensureFonts();
  const doc = getCanvasDoc(id);
  if (!doc) throw new Error(`画布不存在：${id}`);
  const canvas = createCanvas(doc.width, doc.height);
  const ctx = canvas.getContext('2d');
  if (doc.background && String(doc.background) !== 'transparent') {
    ctx.fillStyle = String(doc.background);
    ctx.fillRect(0, 0, doc.width, doc.height);
  }
  for (const op of doc.ops) await applyOp(ctx, op);
  return canvas.encode('png');
}

/** 渲染并写入 workspace/canvas/<id>.png，返回相对路径 */
export async function exportCanvasPng(id) {
  const buf = await renderCanvasPng(id);
  const rel = `${PNG_REL_DIR}/${id}.png`;
  const abs = workspace.safePath(rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, buf);
  return { rel, buffer: buf, url: `/api/canvas/${id}/image` };
}

export function publicCanvas(doc) {
  if (!doc) return null;
  return {
    id: doc.id,
    width: doc.width,
    height: doc.height,
    background: doc.background,
    ops: doc.ops.length,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
    imageUrl: `/api/canvas/${doc.id}/image`,
    path: `${PNG_REL_DIR}/${doc.id}.png`,
  };
}
