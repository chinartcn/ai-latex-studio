import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { PATHS } from './config.js';

const uid = () => crypto.randomBytes(8).toString('hex');
const now = () => new Date().toISOString();
const fileOf = (id) => path.join(PATHS.widgets, `${path.basename(String(id))}.json`);

export function ensureWidgetsDir() {
  fs.mkdirSync(PATHS.widgets, { recursive: true });
}

function writeWidget(w) {
  ensureWidgetsDir();
  const f = fileOf(w.id);
  const tmp = `${f}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(w, null, 2), 'utf8');
  fs.renameSync(tmp, f);
}

export function getWidget(id) {
  try {
    return JSON.parse(fs.readFileSync(fileOf(id), 'utf8'));
  } catch {
    return null;
  }
}

export function listWidgets(conversationId, { includeTrashed = false } = {}) {
  ensureWidgetsDir();
  const out = [];
  for (const f of fs.readdirSync(PATHS.widgets)) {
    if (!f.endsWith('.json')) continue;
    try {
      const w = JSON.parse(fs.readFileSync(path.join(PATHS.widgets, f), 'utf8'));
      if (!includeTrashed && w.trashed) continue;
      // 扩展创建的悬浮窗属于扩展本身，在所有会话中都可见；其它组件仍按会话隔离
      if (!conversationId || w.conversationId === conversationId || w.extId) out.push(w);
    } catch { /* skip */ }
  }
  return out.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
}

/** 回收站：本会话已删除（软删除）的组件 */
export function listTrashedWidgets(conversationId) {
  return listWidgets(conversationId, { includeTrashed: true }).filter((w) => w.trashed);
}

/** 批量移入回收站（软删除，可恢复） */
export function trashWidgets(ids = []) {
  const out = [];
  for (const id of ids) {
    const w = getWidget(id);
    if (!w || w.trashed) continue;
    w.trashed = true;
    w.trashedAt = now();
    if (w.status !== 'closed') {
      w.status = 'closed';
      w.closedAt = now();
    }
    w.updatedAt = now();
    writeWidget(w);
    out.push(w);
  }
  return out;
}

/** 从回收站批量恢复（保持原状态，通常是已关闭，可在窗口面板重新打开） */
export function restoreWidgets(ids = []) {
  const out = [];
  for (const id of ids) {
    const w = getWidget(id);
    if (!w || !w.trashed) continue;
    w.trashed = false;
    delete w.trashedAt;
    w.updatedAt = now();
    writeWidget(w);
    out.push(w);
  }
  return out;
}

/** 彻底删除（不可恢复） */
export function purgeWidgets(ids = []) {
  let count = 0;
  for (const id of ids) {
    const w = getWidget(id);
    if (!w || !w.trashed) continue;
    try {
      fs.unlinkSync(fileOf(id));
      count += 1;
    } catch { /* ignore */ }
  }
  return count;
}

/* ----------------------------- 模板 ----------------------------- */
const SURVEY_JS = `
function render(ctx) {
  var ore = ctx.ore;
  var d = ctx.data || {};
  var qs = d.questions || [];
  var parts = ['<div class="ore-card">'];
  parts.push(ore.title(d.title || '问卷', d.description || ''));
  qs.forEach(function (q, i) {
    var name = 'q' + i;
    var opts = q.options || [];
    var body = '';
    if (q.type === 'text') body = ore.textarea({ name: name, placeholder: q.placeholder || '请输入' });
    else if (q.type === 'rating') body = ore.rating({ name: name, max: q.max || 5 });
    else if (q.type === 'multi') body = opts.map(function (o) { return ore.checkbox({ name: name, value: o, label: o }); }).join('');
    else body = opts.map(function (o) { return ore.radio({ name: name, value: o, label: o }); }).join('');
    parts.push('<div class="ore-q"><div class="ore-q-label">' + (i + 1) + '. ' + ore.esc(q.label || '') + '</div>' + body + '</div>');
  });
  parts.push('<div class="ore-footer">' + ore.button({ label: d.submitLabel || '提交', action: 'submit', color: 'primary', block: true }) + '</div>');
  parts.push('</div>');
  ore.mount(parts.join(''));
  ore.on('submit', function () {
    var root = document.getElementById('app');
    var labels = {};
    var answers = {};
    qs.forEach(function (q, i) {
      var key = q.label || ('问题' + (i + 1));
      labels[key] = q.type || 'single';
      answers[key] = ore.formValue(root, 'q' + i, q.type || 'single');
    });
    ore.emit('submit', { answers: answers, types: labels });
    ore.status('已提交，等待 AI 处理…', 'ok');
  });
}
`;

const TODO_JS = `
function render(ctx) {
  var ore = ctx.ore;
  var d = ctx.data || {};
  var items = (d.items || []).map(function (it, i) {
    if (typeof it === 'string') return { id: 'i' + i, text: it, done: false };
    return { id: String(it.id || ('i' + i)), text: String(it.text || ''), done: Boolean(it.done) };
  });

  function paint() {
    var list = items.map(function (it, i) {
      var payload = ore.esc(JSON.stringify({ id: it.id, index: i }));
      return '<div class="ore-todo' + (it.done ? ' done' : '') + '">' +
        '<label class="ore-todo-main"><input type="checkbox" data-ore-action="toggle" data-ore-payload="' + payload + '"' +
        (it.done ? ' checked' : '') + ' /><span class="ore-todo-text">' + ore.esc(it.text) + '</span></label>' +
        '<button type="button" class="ore-icon" data-ore-action="remove" data-ore-payload="' + payload + '">×</button>' +
        '</div>';
    }).join('');
    var add = '<div class="ore-todo-add">' + ore.input({ name: 'newItem', placeholder: d.placeholder || '添加一项…' }) +
      ore.button({ label: '添加', action: 'add', color: 'secondary' }) + '</div>';
    ore.mount('<div class="ore-card">' + ore.title(d.title || '待办清单', d.description || '') +
      '<div class="ore-todos">' + (list || '<p class="ore-muted">还没有事项</p>') + '</div>' + add + '</div>');
  }

  function snapshot(action) {
    ore.emit('change', { action: action, items: items });
    ore.status('改动已同步，等待 AI 处理…', 'ok');
  }

  ore.on('toggle', function (p) {
    items = items.map(function (it) { return it.id === p.id ? { id: it.id, text: it.text, done: !it.done } : it; });
    paint();
    snapshot('toggle');
  });
  ore.on('remove', function (p) {
    items = items.filter(function (it) { return it.id !== p.id; });
    paint();
    snapshot('remove');
  });
  ore.on('add', function () {
    var root = document.getElementById('app');
    var text = String(ore.formValue(root, 'newItem', 'text') || '').trim();
    if (!text) return;
    items.push({ id: 'n' + Date.now().toString(36), text: text, done: false });
    paint();
    snapshot('add');
  });
  paint();
}
`;

export const TEMPLATES = {
  survey: { label: '问卷', js: SURVEY_JS },
  todo: { label: '待办', js: TODO_JS },
};

/* ----------------------------- 资源 ----------------------------- */
const CSS = `
:root {
  --ore-bg: #11151a;
  --ore-panel: #222831;
  --ore-panel-2: #2b323c;
  --ore-text: #e9eef5;
  --ore-muted: #9aa7b8;
  --ore-border: #3b4552;
  --ore-primary: #6cc349;
  --ore-primary-text: #10200c;
  --ore-ok: #6cc349;
  --ore-warn: #ffd98a;
  /* 与主界面一致的 oreui-web 语义变量 */
  --ore-font-body: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
  --ore-font-display: var(--ore-font-body);
  --ore-color-foreground: #e9eef5;
  --ore-color-border: #4d5a69;
  --ore-color-neutral-surface: #252c35;
  --ore-color-neutral-surface-raised: #303844;
  --ore-color-neutral-surface-deep: #1b2129;
  --ore-color-neutral-surface-sunken: #151a21;
  --ore-color-neutral-text: #c3ccd8;
  color-scheme: dark;
}
:root[data-theme="light"] {
  --ore-bg: #e9edf2;
  --ore-panel: #ffffff;
  --ore-panel-2: #f4f6fa;
  --ore-text: #1b2230;
  --ore-muted: #67738a;
  --ore-border: #d3dae5;
  --ore-primary: #3c8527;
  --ore-primary-text: #ffffff;
  --ore-color-foreground: #1b2230;
  --ore-color-border: #b9c3d2;
  --ore-color-neutral-surface: #ffffff;
  --ore-color-neutral-surface-raised: #f4f6fa;
  --ore-color-neutral-surface-deep: #e9edf2;
  --ore-color-neutral-surface-sunken: #dfe5ee;
  --ore-color-neutral-text: #3c4658;
  color-scheme: light;
}
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; background: transparent; color: var(--ore-text);
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
  font-size: 14px; line-height: 1.55; }
body { padding: 2px 2px 6px; }
#app { display: block; }
h2 { font-size: 16px; margin: 0 0 6px; font-weight: 650; }
p { margin: 0 0 8px; }
.ore-card { background: var(--ore-panel); border: 1px solid var(--ore-border); border-radius: 12px; padding: 14px; }
.ore-muted { color: var(--ore-muted); font-size: 12.5px; margin: 0 0 10px; }
.ore-text { margin: 0 0 8px; }
.ore-label { font-weight: 600; margin-bottom: 5px; }
.ore-list { margin: 4px 0 10px; padding-left: 20px; }
.ore-list li { margin: 2px 0; }
.ore-table-wrap { margin: 6px 0 12px; overflow-x: auto; }
.ore-table-caption { color: var(--ore-muted); font-size: 12px; margin: 0 0 6px; }
.ore-table { width: 100%; border-collapse: collapse; font-size: 13px; }
.ore-table th, .ore-table td { padding: 7px 10px; border-bottom: 1px solid var(--ore-border); text-align: left; vertical-align: top; }
.ore-table th { font-size: 12px; font-weight: 600; color: var(--ore-muted); background: var(--ore-panel-2); }
.ore-table tbody tr:last-child td { border-bottom: none; }
.ore-table.is-striped tbody tr:nth-child(odd) { background: var(--ore-panel-2); }
.ore-table.is-compact th, .ore-table.is-compact td { padding: 4px 7px; }
.ore-table-empty { color: var(--ore-muted); text-align: center; }
.ore-row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.ore-col { display: flex; flex-direction: column; gap: 8px; flex: 1; min-width: 120px; }
.ore-error-card { border-color: #ff7b72; }
.ore-error-card details { margin-top: 8px; }
.ore-error-card summary { cursor: pointer; color: var(--ore-muted); font-size: 12px; }
.ore-btn { appearance: none; border: 1px solid var(--ore-border); background: var(--ore-panel-2);
  color: var(--ore-text); border-radius: 8px; padding: 8px 14px; font-size: 13.5px; cursor: pointer;
  transition: filter .15s, background .15s; }
.ore-btn:hover { filter: brightness(1.12); }
.ore-btn.ore-primary { background: var(--ore-primary); border-color: var(--ore-primary); color: var(--ore-primary-text); }
.ore-btn.ore-secondary { background: var(--ore-panel-2); }
.ore-block { display: block; width: 100%; }
.ore-input { width: 100%; background: var(--ore-panel-2); border: 1px solid var(--ore-border);
  color: var(--ore-text); border-radius: 8px; padding: 8px 10px; font-size: 13.5px; outline: none; }
.ore-input:focus { border-color: var(--ore-primary); }
.ore-textarea { min-height: 76px; resize: vertical; }
.ore-choice { display: flex; align-items: center; gap: 8px; padding: 5px 2px; cursor: pointer; }
.ore-choice input { accent-color: var(--ore-primary); width: 15px; height: 15px; }
.ore-q { margin: 0 0 14px; }
.ore-q-label { font-weight: 600; margin-bottom: 6px; }
.ore-rating { display: flex; gap: 6px; }
.ore-star { cursor: pointer; }
.ore-star input { display: none; }
.ore-star span { font-size: 22px; color: var(--ore-border); transition: color .12s; }
.ore-star input:checked ~ span { color: var(--ore-warn); }
.ore-star:hover span { color: var(--ore-warn); }
.ore-footer { margin-top: 14px; }
.ore-divider { border: none; border-top: 1px solid var(--ore-border); margin: 12px 0; }
.ore-tag { display: inline-block; font-size: 11.5px; padding: 2px 8px; border-radius: 999px;
  border: 1px solid var(--ore-border); color: var(--ore-muted); }
.ore-tag-primary { color: var(--ore-primary); border-color: var(--ore-primary); }
.ore-tag-ok { color: var(--ore-ok); border-color: var(--ore-ok); }
.ore-todos { display: flex; flex-direction: column; gap: 4px; margin: 6px 0 10px; }
.ore-todo { display: flex; align-items: center; gap: 8px; padding: 6px 8px; border-radius: 8px;
  background: var(--ore-panel-2); }
.ore-todo-main { display: flex; align-items: center; gap: 9px; flex: 1; cursor: pointer; }
.ore-todo-main input { accent-color: var(--ore-primary); width: 15px; height: 15px; }
.ore-todo.done .ore-todo-text { text-decoration: line-through; color: var(--ore-muted); }
.ore-todo-text { flex: 1; }
.ore-icon { border: none; background: transparent; color: var(--ore-muted); font-size: 16px;
  cursor: pointer; padding: 0 4px; }
.ore-icon:hover { color: var(--ore-text); }
.ore-todo-add { display: flex; gap: 8px; }
.ore-todo-add .ore-input { flex: 1; }
.ore-status { margin-top: 10px; font-size: 12.5px; color: var(--ore-muted); }
.ore-status.is-ok { color: var(--ore-ok); }
.ore-error { color: #ff7b72; white-space: pre-wrap; font-size: 12px; }
.ore-card-body { margin: 8px 0; }
.ore-card-body:last-child { margin-bottom: 0; }
.ore-svg { display: block; max-width: 100%; height: auto; margin: 8px 0; }
.ore-svg-inline { margin: 8px 0; max-width: 100%; overflow: auto; }
.ore-svg-inline svg { max-width: 100%; height: auto; }
.ore-math-fallback { white-space: pre-wrap; }
.katex-display { margin: 8px 0; overflow-x: auto; overflow-y: hidden; }

/* ------ oreui-web 组件皮肤：与主界面统一（覆盖 Minecraft 像素风） ------ */
ore-button, ore-tag, ore-card, ore-textfield, ore-textarea, ore-switch, ore-checkbox,
ore-radio, ore-progress-bar, ore-progress-ring, ore-spinner, ore-toast, ore-modal {
  --ore-font-body: var(--ore-font-body);
}
ore-button {
  --ore-button-font-size: 13px;
  display: inline-flex; align-items: center; justify-content: center; min-height: 34px;
  padding: 6px 14px; border-radius: 5px; font-weight: 650; letter-spacing: .2px;
  cursor: pointer; user-select: none; white-space: nowrap;
  box-shadow: 0 2px 0 rgba(0,0,0,.3); transition: filter .1s ease;
}
ore-button:hover { filter: brightness(1.07); }
ore-textfield, ore-textarea {
  display: block; width: 100%; --ore-textfield-border-radius: 6px;
}
ore-card { display: block; border-radius: 10px; }
ore-tag { font-size: 11.5px; }
ore-progress-bar { display: block; width: 100%; }
ore-toast { position: fixed; z-index: 900; left: 50%; bottom: 18px; transform: translateX(-50%); }
ore-modal { z-index: 800; }

/* 新增 API 的 UI */
.ore-modal-mask {
  position: fixed; inset: 0; z-index: 950; background: rgba(0,0,0,.55);
  display: flex; align-items: center; justify-content: center; padding: 18px;
}
.ore-modal-box {
  width: min(420px, 92vw); background: var(--ore-panel); border: 1px solid var(--ore-border);
  border-radius: 12px; padding: 16px; box-shadow: 0 18px 60px rgba(0,0,0,.45);
}
.ore-modal-box h3 { margin: 0 0 8px; font-size: 15px; }
.ore-modal-box p { margin: 0 0 14px; color: var(--ore-muted); font-size: 13px; white-space: pre-wrap; }
.ore-modal-actions { display: flex; gap: 8px; justify-content: flex-end; }
.ore-toast-pop {
  position: fixed; z-index: 960; left: 50%; bottom: 16px; transform: translateX(-50%);
  max-width: 90%; padding: 9px 16px; border-radius: 999px; font-size: 13px;
  background: var(--ore-text); color: var(--ore-panel); box-shadow: 0 8px 26px rgba(0,0,0,.35);
  animation: ore-toast-in .18s ease;
}
.ore-toast-pop.is-ok { background: var(--ore-ok); color: #06210f; }
.ore-toast-pop.is-error { background: #d94a4a; color: #fff; }
.ore-toast-pop.is-warn { background: #e0a03a; color: #2a1c00; }
@keyframes ore-toast-in { from { opacity: 0; transform: translate(-50%, 8px); } to { opacity: 1; transform: translate(-50%, 0); } }
.ore-debug-panel {
  position: fixed; left: 6px; right: 6px; bottom: 6px; z-index: 940; max-height: 40vh; overflow: auto;
  background: rgba(10,14,20,.94); color: #cfe3ff; border: 1px solid #36506e; border-radius: 8px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; padding: 8px 10px; white-space: pre-wrap;
}
.ore-debug-panel .ore-debug-close { float: right; cursor: pointer; color: #8cb3ff; border: 0; background: none; font: inherit; }
.ore-icon { display: inline-flex; vertical-align: -0.15em; }

/* 产物卡片（show_artifact） */
.ac-card { border: 1px solid var(--ore-border); border-radius: 10px; overflow: hidden; background: var(--ore-panel); }
.ac-head { display: flex; align-items: center; gap: 8px; padding: 8px 12px; border-bottom: 1px solid var(--ore-border); }
.ac-kind { font-size: 11px; color: var(--ore-primary); font-weight: 700; letter-spacing: .4px; }
.ac-title { flex: 1; min-width: 0; font-size: 13px; font-weight: 650; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ac-id { font-size: 10px; color: var(--ore-muted); }
.ac-preview { display: flex; align-items: center; justify-content: center; padding: 12px; background: var(--ore-panel-2); min-height: 110px; }
.ac-img { max-width: 100%; max-height: 320px; cursor: zoom-in; background: #fff; border-radius: 4px; }
.ac-ph { color: var(--ore-muted); font-size: 12px; padding: 18px; text-align: center; }
.ac-actions { display: flex; flex-wrap: wrap; gap: 8px; padding: 10px 12px; border-top: 1px solid var(--ore-border); }
.ac-btn {
  padding: 6px 12px; border-radius: 6px; border: 1px solid var(--ore-border);
  background: var(--ore-panel-2); color: var(--ore-text); font: inherit; font-size: 12px; cursor: pointer;
}
.ac-btn:hover { border-color: var(--ore-primary); }
.ac-btn.ac-primary { background: var(--ore-primary); color: var(--ore-primary-text); border-color: var(--ore-primary); font-weight: 650; }
.ac-file { display: flex; flex-direction: column; align-items: center; gap: 6px; padding: 16px; text-align: center; }
.ac-file-ext { font-size: 22px; font-weight: 800; letter-spacing: 1px; color: var(--ore-primary); }
.ac-file-name { font-size: 13px; font-weight: 650; word-break: break-all; }
.ac-file-meta { font-size: 11px; color: var(--ore-muted); }
.ac-file .ac-btn { text-decoration: none; margin-top: 4px; }
.ac-coll-list { display: flex; flex-direction: column; }
.ac-row { display: flex; align-items: center; gap: 10px; padding: 9px 12px; border-top: 1px solid var(--ore-border); }
.ac-row:first-child { border-top: 0; }
.ac-row-ext {
  flex: 0 0 auto; width: 34px; height: 34px; display: flex; align-items: center; justify-content: center;
  border-radius: 7px; background: var(--ore-panel-2); color: var(--ore-primary);
  font-size: 10px; font-weight: 800; letter-spacing: .3px;
}
.ac-row-main { flex: 1; min-width: 0; }
.ac-row-title { font-size: 12.5px; font-weight: 650; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ac-row-sub { font-size: 10.5px; color: var(--ore-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ac-row-actions { flex: 0 0 auto; display: flex; gap: 6px; }
.ac-row-actions .ac-btn { padding: 4px 10px; font-size: 11px; }
.ac-full { position: fixed; inset: 0; z-index: 980; background: rgba(0,0,0,.86); display: flex; align-items: center; justify-content: center; padding: 20px; cursor: zoom-out; }
.ac-full img { max-width: 96vw; max-height: 90vh; background: #fff; }
`;

let runtimeCache = null;
function runtimeSource() {
  if (runtimeCache) return runtimeCache;
  try {
    runtimeCache = fs.readFileSync(path.join(PATHS.root, 'src', 'widget-runtime.js'), 'utf8');
  } catch {
    runtimeCache = '';
  }
  return runtimeCache;
}

function safeInline(code) {
  return String(code || '').replace(/<\/script/gi, '<\\/script');
}

function jsonInline(value) {
  return JSON.stringify(value == null ? null : value).replace(/</g, '\\u003c');
}

export function buildDoc(w) {
  const meta = {
    id: w.id,
    title: w.title,
    mode: w.mode,
    template: w.template,
    version: w.version,
  };
  return `<!doctype html>
<html lang="zh-CN" data-theme="dark">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<link rel="stylesheet" href="/vendor/katex/katex.min.css" />
<link rel="stylesheet" href="/vendor/oreui/oreui.css" />
<style>${CSS}</style>
</head>
<body>
<div id="app">${safeInline(w.html)}</div>
<script>window.__ORE__ = { widget: ${jsonInline(meta)}, data: ${jsonInline(w.data || {})} };</script>
<script src="/vendor/oreui/oreui.bundle.js"></script>
<script src="/vendor/lit/lit.global.js"></script>
<script src="/vendor/jszip/jszip.min.js"></script>
<script src="/vendor/mathjs/math.js"></script>
<script src="/vendor/nerdamer/bundle.js"></script>
<script src="/vendor/chart/chart.umd.js"></script>
<script>window.mathjs = window.math;</script>
<script src="/vendor/katex/katex.min.js"></script>
<script src="/vendor/katex/contrib/auto-render.min.js"></script>
<script data-ore-runtime="1">${runtimeSource()}</script>
<script>${safeInline(w.js)}</script>
</body>
</html>`;
}

/* ----------------------------- 创建 / 更新 ----------------------------- */
/** 把 HTML 里的内联 <script> 抽出来延后执行，避免在 ore 运行环境之前执行 */
function splitHtmlScripts(html) {
  const scripts = [];
  const cleaned = String(html || '').replace(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi, (m, attrs, body) => {
    if (/\bsrc\s*=/i.test(attrs)) return m;
    scripts.push(String(body || ''));
    return '';
  });
  return { html: cleaned, js: scripts.join('\n;\n') };
}

/** 悬浮窗几何信息：{x,y,w,h}，缺省由前端挑选位置 */
function normalizeFloat(v) {
  if (!v || typeof v !== 'object') return null;
  const num = (n, min, max) => {
    const x = Number(n);
    if (!Number.isFinite(x)) return null;
    return Math.max(min, Math.min(max, Math.round(x)));
  };
  const out = {};
  const x = num(v.x, 0, 20000); if (x != null) out.x = x;
  const y = num(v.y, 0, 20000); if (y != null) out.y = y;
  const w = num(v.w ?? v.width, 180, 2400); if (w != null) out.w = w;
  const h = num(v.h ?? v.height, 120, 2400); if (h != null) out.h = h;
  return Object.keys(out).length ? out : null;
}

export function createWidget({ conversationId, extId = '', title, mode = 'nonblocking', template = 'custom', html = '', js = '', data = {}, placement = 'inline', float = null }) {
  const tpl = TEMPLATES[template];
  const split = tpl ? { html: '', js: '' } : splitHtmlScripts(html);
  const w = {
    id: uid(),
    conversationId: conversationId || '',
    extId: String(extId || '').slice(0, 64),
    title: String(title || (tpl ? tpl.label : '交互界面')).slice(0, 80),
    mode: mode === 'blocking' ? 'blocking' : 'nonblocking',
    placement: placement === 'float' ? 'float' : 'inline',
    float: normalizeFloat(float),
    template: tpl ? template : 'custom',
    html: tpl ? '' : split.html,
    js: tpl ? tpl.js : [String(js || ''), split.js].filter(Boolean).join('\n;\n'),
    data: data && typeof data === 'object' ? data : {},
    status: 'active',
    collapsed: false,
    version: 1,
    callbacks: [],
    createdAt: now(),
    updatedAt: now(),
  };
  w.doc = buildDoc(w);
  writeWidget(w);
  return w;
}

export function patchWidget(id, patch = {}) {
  const old = getWidget(id);
  if (!old) return null;
  const next = { ...old };
  if (patch.title !== undefined) next.title = String(patch.title || next.title).slice(0, 80);
  if (patch.mode !== undefined) next.mode = patch.mode === 'blocking' ? 'blocking' : 'nonblocking';
  if (patch.template !== undefined && TEMPLATES[patch.template]) {
    next.template = patch.template;
    next.html = '';
    next.js = TEMPLATES[patch.template].js;
  } else if (patch.template === 'custom') {
    next.template = 'custom';
  } else if (patch.template === undefined && (patch.html !== undefined || patch.js !== undefined)) {
    // 直接给 HTML/JS 时按自定义界面处理，避免被旧模板覆盖
    next.template = 'custom';
  }
  if (patch.html !== undefined && next.template === 'custom') {
    const split = splitHtmlScripts(patch.html);
    next.html = split.html;
    const baseJs = patch.js !== undefined ? String(patch.js) : String(next.js || '');
    next.js = [baseJs, split.js].filter(Boolean).join('\n;\n');
  } else if (patch.js !== undefined && next.template === 'custom') {
    next.js = String(patch.js);
  }
  if (patch.data !== undefined && patch.data && typeof patch.data === 'object') next.data = patch.data;
  if (patch.placement !== undefined) next.placement = patch.placement === 'float' ? 'float' : 'inline';
  if (patch.float !== undefined) next.float = normalizeFloat(patch.float);
  if (patch.status !== undefined) next.status = String(patch.status);
  if (patch.collapsed !== undefined) next.collapsed = Boolean(patch.collapsed);
  // 只有内容变化才重建文档；纯 data 推送不递增版本，避免 iframe 反复重载
  const contentChanged = ['title', 'mode', 'template', 'html', 'js', 'placement', 'status']
    .some((k) => patch[k] !== undefined);
  if (contentChanged) {
    next.version = (Number(old.version) || 1) + 1;
    next.doc = buildDoc(next);
  }
  next.updatedAt = now();
  next.callbacks = old.callbacks || [];
  writeWidget(next);
  return next;
}

/** 更新由工具创建/修改的 widget，用于给消息与前端传递 */
export function publicWidget(w) {
  if (!w) return null;
  return {
    id: w.id,
    title: w.title,
    mode: w.mode,
    template: w.template,
    placement: w.placement || 'inline',
    float: w.float || null,
    status: w.status,
    collapsed: Boolean(w.collapsed),
    trashed: Boolean(w.trashed),
    extId: w.extId || '',
    version: w.version,
    doc: w.doc,
    data: w.data,
    createdAt: w.createdAt,
    updatedAt: w.updatedAt,
  };
}

/* ----------------------------- 悬浮窗 ----------------------------- */
/** 本会话中仍在页面上的悬浮窗 */
export function listFloatWidgets(conversationId) {
  return listWidgets(conversationId)
    .filter((w) => w.placement === 'float' && w.status !== 'closed');
}

export function setFloatGeometry(id, float) {
  const w = getWidget(id);
  if (!w) return null;
  // 只更新几何信息，不重建文档 / 不递增版本，避免拖动结束时 iframe 重新加载
  w.float = normalizeFloat(float);
  w.updatedAt = now();
  writeWidget(w);
  return w;
}

/** 关闭组件：悬浮窗会从页面移除，内联组件保留历史但不触发新回调 */
export function closeWidget(id) {
  const w = getWidget(id);
  if (!w) return null;
  w.status = 'closed';
  w.closedAt = now();
  w.updatedAt = now();
  w.doc = buildDoc(w);
  writeWidget(w);
  return w;
}

/* ----------------------------- 回调 ----------------------------- */
export function addCallback(widgetId, action, payload) {
  const w = getWidget(widgetId);
  if (!w) return null;
  w.callbacks = Array.isArray(w.callbacks) ? w.callbacks : [];
  // 同一未交付回调（尤其是脚本错误）只记一次，避免界面反复重渲染时刷屏
  const last = w.callbacks[w.callbacks.length - 1];
  if (last && !last.delivered && last.action === String(action || '')
      && JSON.stringify(last.payload) === JSON.stringify(payload == null ? null : payload)) {
    return { widget: w, callback: last, deduped: true };
  }
  const cb = {
    id: uid(),
    action: String(action || ''),
    payload: payload == null ? null : payload,
    at: now(),
    delivered: false,
  };
  w.callbacks.push(cb);
  w.updatedAt = now();
  writeWidget(w);
  return { widget: w, callback: cb };
}

/** 取出该会话所有尚未交给 AI 的回调，并标记为已交付 */
export function takePendingCallbacks(conversationId) {
  const out = [];
  for (const w of listWidgets(conversationId)) {
    const list = Array.isArray(w.callbacks) ? w.callbacks : [];
    const fresh = list.filter((c) => !c.delivered);
    if (!fresh.length) continue;
    for (const c of fresh) {
      c.delivered = true;
      out.push({
        widgetId: w.id,
        title: w.title,
        mode: w.mode,
        action: c.action,
        payload: c.payload,
        at: c.at,
      });
    }
    w.updatedAt = now();
    writeWidget(w);
  }
  return out;
}

export function setStatus(widgetId, status) {
  const w = getWidget(widgetId);
  if (!w) return null;
  w.status = status;
  w.updatedAt = now();
  writeWidget(w);
  return w;
}
