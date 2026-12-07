import express from 'express';
import compression from 'compression';
import fs from 'node:fs';
import path from 'node:path';
import { PATHS, getSettings, publicSettings, updateSettings, loadSkill, parseProviders, UPLOAD_TTL_MS } from './config.js';
import * as store from './store.js';
import * as memory from './memory.js';
import { chat, buildMessages, modelsURL } from './ai.js';
import { TOOL_DEFS, executeTool, listArtifactsForUI } from './tools.js';
import * as workspace from './workspace.js';
import * as widgets from './widgets.js';
import * as logs from './logs.js';
import * as mcp from './mcp.js';
import * as canvas from './canvas.js';
import * as mathdsl from './mathdsl.js';
import { renderMessage, renderLatex, detectToolchain, parseBlocks } from './render.js';
import * as jobs from './jobs.js';
import * as agents from './agents.js';
import * as extensions from './extensions.js';
import * as history from './history.js';
import { compileTailwind } from './tailwind.js';
import * as updater from './update.js';

const app = express();
app.disable('x-powered-by');
app.use(compression({
  threshold: 1024,
  // SSE 需要逐条即时到达，不能缓冲压缩
  filter: (req, res) => {
    const type = String(res.getHeader('Content-Type') || '');
    if (type.includes('text/event-stream')) return false;
    return compression.filter(req, res);
  },
}));
app.use(express.json({ limit: '30mb' }));

store.ensureDirs();
fs.mkdirSync(PATHS.uploads, { recursive: true });
workspace.ensureWorkspace();
widgets.ensureWidgetsDir();
jobs.markInterruptedJobs();

/* 上传文件自动过期：workspace/upload 下超过 1 小时且未被产物引用的文件会被清理 */
function referencedUploadNames() {
  const names = new Set();
  const addFrom = (text) => {
    for (const m of String(text || '').matchAll(/\/uploads\/([A-Za-z0-9._-]+)/g)) names.add(m[1]);
  };
  for (const { id } of store.listConversations()) {
    const c = store.getConversation(id);
    for (const msg of c?.messages || []) {
      for (const a of msg.attachments || []) {
        const file = path.basename(String(a?.file || ''));
        if (file) names.add(file);
        const wp = String(a?.workspacePath || '');
        if (wp) names.add(path.basename(wp));
      }
      addFrom(msg.content);
    }
  }
  // 产物卡片 / 悬浮窗里也可能引用上传文件
  for (const w of widgets.listWidgets(null, { includeTrashed: true })) {
    addFrom(w.doc);
    addFrom(w.html);
    addFrom(w.js);
    try { addFrom(JSON.stringify(w.data || {})); } catch { /* ignore */ }
  }
  return names;
}

function cleanupUploads() {
  const now = Date.now();
  let names = [];
  try { names = fs.readdirSync(PATHS.uploads); } catch { return; }
  const referenced = referencedUploadNames();
  for (const name of names) {
    if (referenced.has(name)) continue;
    const f = path.join(PATHS.uploads, name);
    try {
      const st = fs.statSync(f);
      if (st.isFile() && now - st.mtimeMs > UPLOAD_TTL_MS) fs.unlinkSync(f);
    } catch { /* 文件可能已被删除 */ }
  }
}
cleanupUploads();
setInterval(cleanupUploads, 5 * 60 * 1000).unref?.();

/* 扩展入口 emit('ui:openWindow' / 'ui:closeWindow') 的平台实现 */
extensions.setUiHooks({
  openWindow: (payload) => {
    const conversationId = String(payload?.conversationId || '') || store.listConversations()[0]?.id;
    if (!conversationId) throw new Error('没有可用会话');
    const w = widgets.createWidget({
      conversationId,
      extId: payload?.extId || '',
      title: payload?.title || '扩展窗口',
      html: payload?.html || '',
      js: payload?.js || '',
      data: payload?.data || {},
      placement: 'float',
      float: payload?.float || null,
    });
    return widgets.publicWidget(w);
  },
  closeWindow: (payload) => {
    const id = String(payload?.widgetId || payload?.id || '');
    if (!id) throw new Error('缺少 widgetId');
    return widgets.publicWidget(widgets.closeWidget(id));
  },
  updateWidget: (payload) => {
    const id = String(payload?.widgetId || payload?.id || '');
    if (!id) throw new Error('缺少 widgetId');
    const patch = {};
    for (const key of ['data', 'html', 'js', 'title', 'status']) {
      if (payload?.[key] !== undefined) patch[key] = payload[key];
    }
    const w = widgets.patchWidget(id, patch);
    if (!w) throw new Error('组件不存在');
    const pub = widgets.publicWidget(w);
    broadcastEvent({ type: 'widget_update', widget: pub });
    return pub;
  },
});
await extensions.initExtensions();

/** 从助手消息里提取 ```svg 块，分配稳定的 svg_id，便于之后按 id 查看/复用 */
function svgMeta(content) {
  try {
    const svgs = parseBlocks(content)
      .filter((b) => b.type === 'svg')
      .map((b) => ({ id: `svg_${store.uid()}`, svg: b.svg, createdAt: new Date().toISOString() }));
    return svgs.length ? { svgs } : {};
  } catch {
    return {};
  }
}

/* 正在等待用户操作的阻塞式 UI：widgetId -> { resolve } */
const pendingUi = new Map();
function waitForUi(widgetId, { timeoutMs = 600000, signal } = {}) {
  return new Promise((resolve) => {
    const finish = (value) => {
      clearTimeout(timer);
      signal?.removeEventListener?.('abort', onAbort);
      pendingUi.delete(widgetId);
      resolve(value);
    };
    const onAbort = () => finish({ aborted: true });
    const timer = setTimeout(() => finish({ timeout: true }), timeoutMs);
    pendingUi.set(widgetId, { resolve: finish });
    signal?.addEventListener?.('abort', onAbort, { once: true });
  });
}

/* 正在等待用户回答的 ask_user：askId -> { resolve } */
const pendingAsks = new Map();

/* 完全控制模式下等待用户确认的 shell：shellId -> { resolve } */
const pendingShells = new Map();

function waitForShell(shellId, { timeoutMs = 120000, signal } = {}) {
  return new Promise((resolve) => {
    const finish = (value) => {
      clearTimeout(timer);
      signal?.removeEventListener?.('abort', onAbort);
      pendingShells.delete(shellId);
      resolve(value);
    };
    const onAbort = () => finish({ approved: false });
    const timer = setTimeout(() => finish({ approved: false, timeout: true }), timeoutMs);
    pendingShells.set(shellId, { resolve: finish });
    signal?.addEventListener?.('abort', onAbort, { once: true });
  });
}

/* 正在生成的对话：conversationId -> state
   生成与 HTTP 连接解耦，刷新页面后可通过 /api/conversations/:id/stream 重新接上。 */
const activeChats = new Map();

function createChatState(conversationId) {
  const state = {
    conversationId,
    controller: new AbortController(),
    subscribers: new Set(),
    full: '',
    reasoning: '',
    uiWidgets: [],
    mathItems: [],
    toolRuns: [],
    cancelled: false,
    saved: false,
    streamBuf: [],
    flushTimer: null,
    startedAt: new Date().toISOString(),
  };
  state.snapshot = () => ({
    full: state.full,
    reasoning: state.reasoning,
    tools: state.toolRuns,
    ui: state.uiWidgets,
    math: state.mathItems,
    startedAt: state.startedAt,
  });
  return state;
}

function chatBroadcast(state, obj) {
  const line = `data: ${JSON.stringify(obj)}\n\n`;
  for (const sub of [...state.subscribers]) {
    try { sub.write(line); } catch { state.subscribers.delete(sub); }
  }
}

function chatHeartbeat(state) {
  for (const sub of [...state.subscribers]) {
    try { sub.write(': ping\n\n'); } catch { state.subscribers.delete(sub); }
  }
}

/* 把上游高频 delta 合并成更少的 SSE 事件，降低写包与前端更新次数 */
const STREAM_FLUSH_MS = 20;
function flushChatStream(state) {
  if (state.flushTimer) {
    clearTimeout(state.flushTimer);
    state.flushTimer = null;
  }
  const parts = state.streamBuf.splice(0);
  for (const p of parts) chatBroadcast(state, { type: p.type, delta: p.text });
}
function queueChatStream(state, type, text) {
  const buf = state.streamBuf;
  const last = buf[buf.length - 1];
  if (last && last.type === type) last.text += text;
  else buf.push({ type, text });
  if (!state.flushTimer) {
    state.flushTimer = setTimeout(() => flushChatStream(state), STREAM_FLUSH_MS);
  }
}

function sseHeaders(res) {
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.socket?.setNoDelay?.(true);
  res.flushHeaders?.();
}
function waitForAsk(askId, { timeoutMs = 600000, signal } = {}) {
  return new Promise((resolve) => {
    const finish = (value) => {
      clearTimeout(timer);
      signal?.removeEventListener?.('abort', onAbort);
      pendingAsks.delete(askId);
      resolve(value);
    };
    const onAbort = () => finish({ aborted: true });
    const timer = setTimeout(() => finish({ timeout: true }), timeoutMs);
    pendingAsks.set(askId, { resolve: finish });
    signal?.addEventListener?.('abort', onAbort, { once: true });
  });
}

/* 选项既可能是字符串，也可能是 {label,value} 之类的对象；统一成 {label,value} */
function askOptionText(o) {
  if (o == null) return '';
  if (typeof o === 'string' || typeof o === 'number' || typeof o === 'boolean') return String(o);
  if (typeof o === 'object') {
    const v = o.label ?? o.text ?? o.title ?? o.name ?? o.value ?? '';
    return typeof v === 'string' ? v : JSON.stringify(v);
  }
  return String(o);
}

function normalizeAskOptions(raw) {
  let list = raw;
  if (typeof list === 'string') {
    try { list = JSON.parse(list); } catch { list = list.split(/\s*[|,，]\s*/); }
  }
  if (!Array.isArray(list)) return [];
  return list.map((o) => {
    const label = askOptionText(o).trim().slice(0, 200);
    const value = o && typeof o === 'object' && o.value != null ? String(o.value).slice(0, 200) : label;
    return { label, value };
  }).filter((o) => o.label).slice(0, 6);
}

// 前端由 Vite 构建到 dist/：React + Showdown + KaTeX + oreui-web 全部打包进产物
const distReady = fs.existsSync(path.join(PATHS.dist, 'index.html'));
if (distReady) {
  // 带 hash 的构建产物可以长期缓存
  app.use('/assets', express.static(path.join(PATHS.dist, 'assets'), {
    index: false, maxAge: '1y', immutable: true,
  }));
  app.use(express.static(PATHS.dist, { index: false, maxAge: 0 }));
}
// 上传文件：超过 1 小时直接 404 并删除，避免过期附件继续被访问
app.get('/uploads/:file', (req, res) => {
  const name = String(req.params.file || '');
  if (!name || name !== path.basename(name)) return res.status(404).end();
  const file = path.join(PATHS.uploads, name);
  try {
    const st = fs.statSync(file);
    if (!st.isFile()) return res.status(404).end();
    if (Date.now() - st.mtimeMs > UPLOAD_TTL_MS && !referencedUploadNames().has(name)) {
      fs.unlinkSync(file);
      return res.status(404).json({ error: '文件已过期' });
    }
    res.setHeader('Cache-Control', 'no-store');
    return res.sendFile(file, { dotfiles: 'deny' });
  } catch {
    return res.status(404).end();
  }
});
app.use('/vendor/katex', express.static(path.join(PATHS.root, 'node_modules', 'katex', 'dist'), {
  index: false,
  maxAge: '7d',
}));
// oreui-web 组件库（供 widget iframe 使用，保证与主界面同一套组件）
app.use('/vendor/oreui', express.static(path.join(PATHS.root, 'vendor', 'oreui'), {
  index: false,
  maxAge: '7d',
}));
// Lit 运行时（widget / 扩展页面用；允许 sandbox 的 null origin 加载）
app.use('/vendor/lit', express.static(path.join(PATHS.root, 'vendor', 'lit'), {
  index: false,
  maxAge: '7d',
  setHeaders: (res) => res.setHeader('Access-Control-Allow-Origin', '*'),
}));
// JSZip（widget 内置，render_ui 里可直接 new JSZip()）
app.use('/vendor/jszip', express.static(path.join(PATHS.root, 'node_modules', 'jszip', 'dist'), {
  index: false,
  maxAge: '7d',
  setHeaders: (res) => res.setHeader('Access-Control-Allow-Origin', '*'),
}));
// mathjs / nerdamer（widget 与扩展页面全局可用）
app.use('/vendor/mathjs', express.static(path.join(PATHS.root, 'node_modules', 'mathjs', 'lib', 'browser'), {
  index: false,
  maxAge: '7d',
  setHeaders: (res) => res.setHeader('Access-Control-Allow-Origin', '*'),
}));
app.use('/vendor/nerdamer', express.static(path.join(PATHS.root, 'node_modules', 'nerdamer', 'dist'), {
  index: false,
  maxAge: '7d',
  setHeaders: (res) => res.setHeader('Access-Control-Allow-Origin', '*'),
}));
// Chart.js（widget / 扩展页面全局可用；已 vendor 到 vendor/chart）
app.use('/vendor/chart', express.static(path.join(PATHS.root, 'vendor', 'chart'), {
  index: false,
  maxAge: '7d',
  setHeaders: (res) => res.setHeader('Access-Control-Allow-Origin', '*'),
}));
// lucide 图标库（widget / 扩展页面全局可用；lucide.global.js 为 vanilla IIFE，lucide-react.esm.js 供主前端 alias）
app.use('/vendor/lucide', express.static(path.join(PATHS.root, 'vendor', 'lucide'), {
  index: false,
  maxAge: '7d',
  setHeaders: (res) => res.setHeader('Access-Control-Allow-Origin', '*'),
}));

const asyncRoute = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

/* ----------------------------- 元信息 ----------------------------- */
app.get('/api/health', (req, res) => {
  const tc = detectToolchain(req.query.refresh === '1');
  const s = getSettings();
  res.json({
    ok: true,
    name: 'AI LaTeX Studio',
    version: '1.1.0',
    frontend: { framework: 'React', markdown: 'Showdown', ui: 'oreui-web', built: distReady },
    tex: { ...tc, hint: tc.ready ? (tc.engine === 'node-tectonic' ? `内置 node-tectonic ${tc.version}，TikZ / neuralnetwork 可编译为 SVG` : 'TikZ / neuralnetwork 可编译为 SVG') : (tc.reason ? `未安装 TeX 引擎：${tc.reason}` : '未安装 TeX 引擎，图形将以源码展示') },
    ai: { model: s.OPENAI_MODEL, baseURL: s.OPENAI_BASE_URL, configured: Boolean(s.OPENAI_API_KEY && s.OPENAI_API_KEY !== 'sk-your-key-here') },
    katex: true,
    skillLoaded: Boolean(loadSkill()),
  });
});

/* ----------------------------- 关于 / 更新 ----------------------------- */
const pkgInfo = (() => {
  try { return JSON.parse(fs.readFileSync(path.join(PATHS.root, 'package.json'), 'utf8')); }
  catch { return {}; }
})();

app.get('/api/about', (req, res) => {
  const updateLock = updater.getUpdateDisabled();
  res.json({
    name: 'AI LaTeX Studio',
    version: pkgInfo.version || '',
    description: pkgInfo.description || 'AI 驱动的 LaTeX 展示引擎',
    updateDisabled: Boolean(updateLock),
    updateDisabledReason: updateLock ? updateLock.reason : '',
    author: { name: 'rtcn', github: 'chinartcn', gitee: 'gitrtcn' },
    links: {
      github: 'https://github.com/chinartcn/ai-latex-studio',
      gitee: 'https://gitee.com/gitrtcn',
    },
  });
});

/* 启动时自动检查更新的结果（null = 尚在检查中） */
let startupCheck = null;
let startupCheckStarted = false;

app.get('/api/update/check', asyncRoute(async (req, res) => {
  res.json(await updater.checkUpdate());
}));

app.get('/api/update/status', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json(updater.getUpdateState());
});

/* 启动时自动检查的结果（前端据此提示「发现新版本」）；检查完成前返回 pending */
app.get('/api/update/startup-check', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json(startupCheck || { ok: true, pending: true });
});

/* 优雅关闭：仅允许本机调用（last kill / 脚本停止服务） */
app.post('/api/shutdown', (req, res) => {
  const ip = req.socket.remoteAddress || '';
  if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(ip)) {
    return res.status(403).json({ error: '仅允许本机调用' });
  }
  res.json({ ok: true });
  setTimeout(() => process.exit(0), 300);
});

app.post('/api/update/apply', (req, res) => {
  res.json(updater.startUpdate());
});

/* Tailwind 子集编译：widget / 扩展页面把实际使用的 class 发过来，返回对应 utilities。
   允许跨域（widget iframe 是 sandbox 的 null origin）。 */
app.options('/api/tailwind', (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Max-Age', '86400');
  res.end();
});
app.post('/api/tailwind', asyncRoute(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  const classes = Array.isArray(req.body?.classes) ? req.body.classes : [];
  const css = await compileTailwind(classes);
  res.type('text/css; charset=utf-8').send(css);
}));

/* workspace 内的静态文件（供 widget / 扩展用 importJS 加载本地脚本） */
app.get('/api/workspace/raw', (req, res) => {
  let abs;
  try {
    abs = workspace.safePath(req.query.path);
  } catch (e) {
    return res.status(400).json({ error: e.message });
  }
  if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
    return res.status(404).json({ error: '文件不存在' });
  }
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'no-store');
  res.sendFile(abs, { dotfiles: 'allow' });
});

/* widget 侧文件管理（ore.fs.*）；所有路径都经过 workspace.safePath 校验 */
app.get('/api/workspace/list', (req, res) => {
  try {
    const entries = workspace.listDirEntries(req.query.path || '.', {
      recursive: req.query.recursive === '1' || req.query.recursive === 'true',
      limit: req.query.limit,
    });
    res.json({
      ok: true,
      path: String(req.query.path || '.'),
      entries,
      dirs: entries.filter((e) => e.type === 'dir'),
      files: entries.filter((e) => e.type !== 'dir'),
    });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

app.post('/api/workspace/write', (req, res) => {
  try {
    const r = workspace.writeFileContent(req.body?.path, req.body?.content, {
      encoding: req.body?.encoding,
      append: req.body?.append === true,
    });
    res.json({ ok: true, ...r });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

app.post('/api/workspace/mkdir', (req, res) => {
  try {
    res.json({ ok: true, ...workspace.mkdirPath(req.body?.path) });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

app.post('/api/workspace/delete', (req, res) => {
  try {
    res.json({ ok: true, ...workspace.deletePath(req.body?.path, { recursive: req.body?.recursive === true }) });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

app.post('/api/workspace/rename', (req, res) => {
  try {
    res.json({ ok: true, ...workspace.renamePath(req.body?.from, req.body?.to) });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

/* 编辑器文件面板：运行 workspace 内的 .canvas / .math / LaTeX 文件 */
app.post('/api/workspace/run', asyncRoute(async (req, res) => {
  let abs;
  try {
    abs = workspace.safePath(req.body?.path);
  } catch (e) {
    return res.status(400).json({ error: e.message });
  }
  if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
    return res.status(404).json({ error: '文件不存在' });
  }
  const ext = path.extname(abs).slice(1).toLowerCase();
  const rel = path.relative(workspace.WS, abs).replace(/\\/g, '/');
  if (fs.statSync(abs).size > 4 * 1024 * 1024) {
    return res.status(400).json({ error: '文件过大（最大 4MB）' });
  }

  if (ext === 'canvas') {
    const compiled = canvas.compileCanvasFile(rel);
    const doc = canvas.createCanvasDoc({});
    try {
      canvas.addCanvasOps(doc.id, [{ op: 'script', code: compiled.code, compiled: true }]);
      const png = await canvas.renderCanvasPng(doc.id);
      return res.json({
        ok: true,
        kind: 'canvas',
        file: rel,
        canvas: { width: doc.width, height: doc.height, background: doc.background, ops: doc.ops.length },
        image: `data:image/png;base64,${png.toString('base64')}`,
      });
    } finally {
      canvas.deleteCanvasDoc(doc.id);
    }
  }

  const source = fs.readFileSync(abs, 'utf8');
  if (ext === 'math') {
    const result = mathdsl.runMathScript(source, { filename: abs });
    let svg = '';
    if (result.lastTex) {
      try {
        const rendered = await renderLatex(`\\[${result.lastTex}\\]`);
        if (rendered.kind === 'svg') svg = rendered.svg;
      } catch { /* 公式渲染失败不影响结果返回 */ }
    }
    return res.json({
      ok: true,
      kind: 'math',
      file: rel,
      output: result.output || '',
      lastTex: result.lastTex || '',
      lastLabel: result.lastLabel || '',
      variables: result.variables || {},
      exports: Object.keys(result.exports || {}),
      svg,
    });
  }

  if (ext === 'tex' || ext === 'latex') {
    const rendered = await renderLatex(source, { force: Boolean(req.body?.force) });
    return res.json({ ok: true, kind: 'tex', file: rel, render: rendered });
  }

  return res.status(400).json({ error: `暂不支持运行 .${ext || '无扩展名'} 文件（支持 .canvas / .math / .tex）` });
}));

/* 全局日志：任何调用方（模型工具 / widget / 扩展 / 前端）都可写入，所有调用方都可读取 */
function logsCors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,DELETE,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Cache-Control', 'no-store');
}
app.options('/api/logs', (req, res) => {
  logsCors(res);
  res.end();
});
app.get('/api/logs', (req, res) => {
  logsCors(res);
  res.json({ ok: true, ...logs.listLogs(req.query) });
});
app.post('/api/logs', (req, res) => {
  logsCors(res);
  try {
    const entry = logs.writeLog(req.body || {});
    res.status(201).json({ ok: true, entry });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});
app.delete('/api/logs', (req, res) => {
  logsCors(res);
  logs.clearLogs();
  res.json({ ok: true });
});

/* 服务端画布 API（widget / 扩展也可调用，故开放 CORS） */
app.use('/api/canvas', (req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(204).end();
  next();
});

app.post('/api/canvas', asyncRoute(async (req, res) => {
  const doc = canvas.createCanvasDoc(req.body || {});
  res.json({ ok: true, canvas: canvas.publicCanvas(doc) });
}));

app.get('/api/canvas', (req, res) => {
  res.json({ ok: true, canvases: canvas.listCanvasDocs().map(canvas.publicCanvas) });
});

app.get('/api/canvas/:id/image', asyncRoute(async (req, res) => {
  try {
    const png = await canvas.renderCanvasPng(req.params.id);
    res.setHeader('Cache-Control', 'no-store');
    res.type('png').send(png);
  } catch (e) {
    res.status(404).json({ error: e.message });
  }
}));

app.get('/api/canvas/:id', (req, res) => {
  const doc = canvas.getCanvasDoc(req.params.id);
  if (!doc) return res.status(404).json({ error: '画布不存在' });
  res.json({ ok: true, canvas: canvas.publicCanvas(doc) });
});

app.post('/api/canvas/:id/draw', (req, res) => {
  try {
    const doc = canvas.addCanvasOps(req.params.id, req.body?.ops);
    res.json({ ok: true, canvas: canvas.publicCanvas(doc) });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

app.delete('/api/canvas/:id', (req, res) => {
  const ok = canvas.deleteCanvasDoc(req.params.id);
  res.json({ ok, deleted: ok });
});

/* 服务端 .math 模块 API（widget / 扩展 import .math 并调用导出函数） */
app.use('/api/math', (req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(204).end();
  next();
});

app.post('/api/math/import', (req, res) => {
  try {
    const info = mathdsl.listMathModuleExports(req.body?.file);
    res.json({ ok: true, ...info });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

app.post('/api/math/call', (req, res) => {
  try {
    const body = req.body || {};
    const result = mathdsl.callMathModuleFunction(body.file, body.name, body.args);
    res.json({ ok: true, result });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

/* .math 交互区（REPL）：widget 面板通过以下接口反复求值，变量与函数在会话内保持 */
app.post('/api/math/session', (req, res) => {
  const session = mathdsl.createMathSession({
    conversationId: req.body?.conversationId,
    title: req.body?.title,
  });
  res.json({ ok: true, session: mathdsl.publicMathSession(session) });
});

app.get('/api/math/session/:id', (req, res) => {
  const session = mathdsl.getMathSession(req.params.id);
  if (!session) return res.status(404).json({ error: '交互区不存在或已过期' });
  res.json({ ok: true, session: mathdsl.publicMathSession(session) });
});

app.post('/api/math/session/:id/eval', (req, res) => {
  try {
    const res0 = mathdsl.evalMathSession(req.params.id, req.body?.code);
    const session = mathdsl.getMathSession(req.params.id);
    res.json({
      ok: true,
      output: res0.output,
      lastTex: res0.lastTex,
      variables: res0.variables,
      session: mathdsl.publicMathSession(session),
    });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

app.post('/api/math/session/:id/reset', (req, res) => {
  const session = mathdsl.resetMathSession(mathdsl.getMathSession(req.params.id));
  if (!session) return res.status(404).json({ error: '交互区不存在或已过期' });
  res.json({ ok: true, session: mathdsl.publicMathSession(session) });
});

app.delete('/api/math/session/:id', (req, res) => {
  res.json({ ok: mathdsl.deleteMathSession(req.params.id) });
});

/* 测试 MCP 服务器：返回其工具列表 */
app.post('/api/mcp/test', asyncRoute(async (req, res) => {
  try {
    const body = req.body || {};
    let server = body;
    if (!body.token && body.id) {
      const saved = mcp.getServers().find((s) => s.id === String(body.id));
      if (saved) server = { ...saved, ...body, token: saved.token };
    }
    const tools = await mcp.testServer(server);
    res.json({ ok: true, count: tools.length, tools });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
}));

app.get('/api/settings', (req, res) => res.json(publicSettings()));
app.put('/api/settings', (req, res) => res.json(updateSettings(req.body || {})));

/* 向供应商获取模型列表（OpenAI 兼容 GET /models） */
app.post('/api/ai/models', asyncRoute(async (req, res) => {
  try {
    const body = req.body || {};
    let baseURL = String(body.baseURL || '').trim();
    let apiKey = String(body.apiKey || '').trim();
    if (!apiKey && body.id) {
      const saved = parseProviders(getSettings().AI_PROVIDERS)
        .find((p) => String(p?.id || '') === String(body.id));
      if (saved) {
        baseURL = baseURL || String(saved.baseURL || '');
        apiKey = String(saved.apiKey || '');
      }
    }
    const url = modelsURL(baseURL);
    const headers = { Accept: 'application/json' };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
    const resp = await fetch(url, { headers, signal: AbortSignal.timeout(20000) });
    if (!resp.ok) {
      let detail = `HTTP ${resp.status}`;
      try { detail = (await resp.json())?.error?.message || detail; } catch { /* ignore */ }
      throw new Error(`上游返回 ${resp.status}：${detail}`);
    }
    const data = await resp.json();
    const list = Array.isArray(data) ? data : (Array.isArray(data?.data) ? data.data : []);
    const models = list.map((m) => String(m?.id || m?.name || '')).filter(Boolean);
    if (!models.length) throw new Error('供应商未返回任何模型（或该接口不是 OpenAI 兼容 /models）');
    res.json({ models });
  } catch (e) {
    res.status(400).json({ error: e.message || '获取模型失败' });
  }
}));
app.get('/api/skill', (req, res) => res.type('text/markdown; charset=utf-8').send(loadSkill()));

/* ----------------------------- 上传 ----------------------------- */
app.post('/api/upload', asyncRoute(async (req, res) => {
  cleanupUploads();
  const name = String(req.body?.name || 'file').slice(0, 120);
  const type = String(req.body?.type || 'application/octet-stream').slice(0, 80);
  const raw = String(req.body?.data || '');
  const base64 = raw.includes(',') ? raw.slice(raw.indexOf(',') + 1) : raw;
  const buf = Buffer.from(base64, 'base64');
  if (!buf.length) return res.status(400).json({ error: '文件内容为空' });
  if (buf.length > 20 * 1024 * 1024) return res.status(413).json({ error: '文件不能超过 20MB' });
  const ext = (path.extname(name) || '').slice(0, 12).replace(/[^.a-zA-Z0-9]/g, '');
  const file = `${store.uid()}${ext}`;
  const absPath = path.join(PATHS.uploads, file);
  fs.writeFileSync(absPath, buf);
  res.status(201).json({
    id: store.uid(),
    file,
    name,
    type,
    size: buf.length,
    url: `/uploads/${file}`,
    path: `/uploads/${file}`,
    workspacePath: `upload/${file}`,
    absPath,
    expiresAt: new Date(Date.now() + UPLOAD_TTL_MS).toISOString(),
  });
}));

/* ----------------------------- 记忆 ----------------------------- */
app.get('/api/memories', (req, res) => res.json(memory.listMemories()));
app.post('/api/memories', (req, res) => {
  const title = String(req.body?.title || '').trim();
  const content = String(req.body?.content || '').trim();
  if (!title) return res.status(400).json({ error: '标题不能为空' });
  if (!content) return res.status(400).json({ error: '记忆内容不能为空' });
  const m = memory.addMemory(title, content, req.body?.tags);
  if (!m) return res.status(400).json({ error: '标题和内容不能为空' });
  res.status(201).json(m);
});
app.delete('/api/memories/:id', (req, res) => res.json({ ok: memory.deleteMemory(req.params.id) }));

/* ----------------------------- 后台任务 ----------------------------- */
app.get('/api/jobs', (req, res) => {
  const conversationId = String(req.query.conversationId || '');
  res.json(jobs.listJobs(conversationId || null, Number(req.query.limit) || 50));
});
app.get('/api/jobs/:id', (req, res) => {
  const job = jobs.getJob(req.params.id);
  if (!job) return res.status(404).json({ error: '任务不存在' });
  res.json(job);
});
app.post('/api/jobs/:id/kill', (req, res) => {
  res.json({ ok: jobs.killJob(req.params.id) });
});

/* ----------------------------- 页面 UI ----------------------------- */
app.get('/api/widgets/:id', (req, res) => {
  const w = widgets.getWidget(req.params.id);
  if (!w) return res.status(404).json({ error: '组件不存在' });
  res.json(widgets.publicWidget(w));
});

/* 关闭组件 / 悬浮窗 */
app.post('/api/widgets/:id/close', (req, res) => {
  const w = widgets.closeWidget(req.params.id);
  if (!w) return res.status(404).json({ error: '组件不存在' });
  res.json({ ok: true, widget: widgets.publicWidget(w) });
});

/* 持久化悬浮窗位置与尺寸 */
app.post('/api/widgets/:id/float', (req, res) => {
  const w = widgets.setFloatGeometry(req.params.id, req.body?.float || req.body || {});
  if (!w) return res.status(404).json({ error: '组件不存在' });
  res.json({ ok: true, float: w.float || null });
});

/* 窗口回收站：批量软删除 / 恢复 / 彻底删除 */
const widgetIds = (body) => (Array.isArray(body?.ids) ? body.ids : [])
  .map((x) => String(x || '')).filter(Boolean).slice(0, 500);

app.post('/api/widgets/trash', (req, res) => {
  const list = widgets.trashWidgets(widgetIds(req.body));
  res.json({ ok: true, count: list.length, ids: list.map((w) => w.id) });
});

app.post('/api/widgets/trash/restore', (req, res) => {
  const list = widgets.restoreWidgets(widgetIds(req.body));
  res.json({ ok: true, count: list.length, ids: list.map((w) => w.id) });
});

app.post('/api/widgets/trash/purge', (req, res) => {
  const count = widgets.purgeWidgets(widgetIds(req.body));
  res.json({ ok: true, count });
});

/* 交互界面内嵌 workspace/ 里的 SVG */
app.get('/api/workspace/svg', (req, res) => {
  const rel = String(req.query.path || '').trim();
  if (!rel) return res.status(400).json({ error: '缺少 path' });
  if (!/\.svg$/i.test(rel)) return res.status(400).json({ error: '只支持 .svg 文件' });
  let file;
  try {
    file = workspace.safePath(rel);
    const st = fs.statSync(file);
    if (!st.isFile()) return res.status(404).json({ error: '文件不存在' });
    if (st.size > 8 * 1024 * 1024) return res.status(413).json({ error: 'SVG 文件过大' });
  } catch {
    return res.status(404).json({ error: '文件不存在' });
  }
  res.type('image/svg+xml');
  res.set('Cache-Control', 'no-store');
  fs.createReadStream(file).pipe(res);
});

/* 全局事件流：向所有页面推送 widget 数据更新等 */
const eventClients = new Set();
function broadcastEvent(obj) {
  const line = `data: ${JSON.stringify(obj)}\n\n`;
  for (const res of [...eventClients]) {
    try { res.write(line); } catch { eventClients.delete(res); }
  }
}

app.get('/api/events', (req, res) => {
  sseHeaders(res);
  eventClients.add(res);
  res.write('data: {"type":"hello"}\n\n');
  const timer = setInterval(() => {
    try { res.write(': ping\n\n'); } catch { /* ignore */ }
  }, 20000);
  res.on('close', () => {
    clearInterval(timer);
    eventClients.delete(res);
  });
});

app.post('/api/widgets/:id/update', (req, res) => {
  const patch = {};
  for (const key of ['data', 'html', 'js', 'title', 'status']) {
    if (req.body?.[key] !== undefined) patch[key] = req.body[key];
  }
  const w = widgets.patchWidget(req.params.id, patch);
  if (!w) return res.status(404).json({ error: '组件不存在' });
  const pub = widgets.publicWidget(w);
  broadcastEvent({ type: 'widget_update', widget: pub });
  res.json(pub);
});

app.post('/api/widgets', (req, res) => {
  const conversationId = String(req.body?.conversationId || '');
  if (!store.getConversation(conversationId)) return res.status(404).json({ error: '会话不存在' });
  const w = widgets.createWidget({
    conversationId,
    extId: req.body?.extId || '',
    title: req.body?.title || '扩展窗口',
    html: req.body?.html || '',
    js: req.body?.js || '',
    data: req.body?.data || {},
    placement: 'float',
    float: req.body?.float || null,
  });
  res.status(201).json(widgets.publicWidget(w));
});

/* 把已有组件作为悬浮窗打开（不改变原组件内容） */
app.post('/api/widgets/:id/open', (req, res) => {
  const old = widgets.getWidget(req.params.id);
  if (!old) return res.status(404).json({ error: '组件不存在' });
  const w = widgets.patchWidget(req.params.id, { placement: 'float', status: 'active' });
  res.json(widgets.publicWidget(w));
});

app.post('/api/ui/callback', (req, res) => {
  const widgetId = String(req.body?.widgetId || '');
  const action = String(req.body?.action || '');
  const payload = req.body?.payload ?? null;
  if (!widgets.getWidget(widgetId)) return res.status(404).json({ error: '组件不存在' });
  // 同一组件的脚本错误只上报一次（内联卡片与页面层可能同时上报）
  if (action === '__script_error') {
    const cur = widgets.getWidget(widgetId);
    // 旧版本 iframe 迟到的错误不能影响已重新渲染的新版本
    const version = Number(payload?.version);
    if (version && cur && version !== Number(cur.version)) {
      return res.json({ ok: true, stale: true });
    }
    if (cur?.status === 'error') return res.json({ ok: true, deduped: true });
    widgets.setStatus(widgetId, 'error');
  }
  // 阻塞式组件正在等待：直接唤醒本轮对话，不再重复记入待交付队列
  const pending = pendingUi.get(widgetId);
  if (pending) {
    pending.resolve({ action, payload });
    return res.json({ ok: true });
  }
  const saved = widgets.addCallback(widgetId, action, payload);
  res.json({ ok: true, widget: widgets.publicWidget(saved.widget) });
});

/* ask_user 采用阻塞式：回答后本轮对话继续，而不是新开一轮 */
app.post('/api/ask/:id/answer', (req, res) => {
  const askId = String(req.params.id || '');
  const answer = String(req.body?.answer ?? '').slice(0, 4000);
  const pending = pendingAsks.get(askId);
  if (!pending) return res.status(410).json({ error: '该提问已结束' });
  if (!answer) return res.status(400).json({ error: '回答不能为空' });
  pending.resolve({ answer });
  res.json({ ok: true });
});

/* 完全控制模式：页面弹窗确认后放行 shell */
app.post('/api/shell/:id/decision', (req, res) => {
  const shellId = String(req.params.id || '');
  const pending = pendingShells.get(shellId);
  if (!pending) return res.status(410).json({ error: '该确认已结束' });
  const approved = req.body?.approved === true;
  pending.resolve({ approved });
  res.json({ ok: true, approved });
});

/* 扩展页面事件：下一次模型调用时注入给主 agent */
const pendingExtEvents = new Map();
function takeExtEvents(conversationId) {
  const list = pendingExtEvents.get(conversationId) || [];
  pendingExtEvents.delete(conversationId);
  return list;
}
function formatExtEvents(list) {
  return [
    '以下是扩展页面发来的事件（据此决定是否执行操作或回复；不要向用户复述原始 JSON）：',
    ...list.map((e) => `- 扩展 ${e.extId} · ${e.action}：${JSON.stringify(e.payload).slice(0, 2000)}`),
  ].join('\n');
}

app.post('/api/extensions/:id/event', (req, res) => {
  const ext = extensions.getExtension(req.params.id);
  if (!ext?.enabled) return res.status(404).json({ error: '扩展未启用' });
  const conversationId = String(req.body?.conversationId || '');
  if (!store.getConversation(conversationId)) return res.status(404).json({ error: '会话不存在' });
  const list = pendingExtEvents.get(conversationId) || [];
  list.push({
    extId: ext.id,
    action: String(req.body?.action || ''),
    payload: req.body?.payload ?? null,
    at: new Date().toISOString(),
  });
  pendingExtEvents.set(conversationId, list.slice(-50));
  res.json({ ok: true });
});

/* ----------------------------- 扩展系统 ----------------------------- */
app.get('/api/extensions', (req, res) => res.json(extensions.listExtensions()));

app.get('/api/extensions/public', (req, res) => {
  res.json(extensions.listExtensions({ enabledOnly: true }));
});

app.post('/api/extensions', asyncRoute(async (req, res) => {
  const { id, manifest, files, enabled } = req.body || {};
  const r = await extensions.createExtension({ id, manifest, files, enabled: enabled === true });
  if (r.error) return res.status(400).json({ error: r.error });
  res.status(201).json(r);
}));

app.post('/api/extensions/install', asyncRoute(async (req, res) => {
  const data = String(req.body?.data || '');
  if (!data) return res.status(400).json({ error: '缺少 zip 数据' });
  try {
    res.json(await extensions.installExtensionZip(Buffer.from(data, 'base64')));
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
}));

app.patch('/api/extensions/:id', asyncRoute(async (req, res) => {
  const r = await extensions.setExtensionEnabled(req.params.id, req.body?.enabled === true);
  if (r.error) return res.status(400).json({ error: r.error });
  res.json(r);
}));

app.delete('/api/extensions/:id', asyncRoute(async (req, res) => {
  const r = await extensions.deleteExtension(req.params.id);
  if (r.error) return res.status(400).json({ error: r.error });
  res.json(r);
}));

app.get('/api/extensions/:id/store', (req, res) => {
  const ext = extensions.getExtension(req.params.id);
  if (!ext?.enabled) return res.status(404).json({ error: '扩展未启用' });
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'no-store');
  res.json({ id: req.params.id, store: extensions.readExtensionStore(req.params.id) });
});
app.options('/api/extensions/:id/store', (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS');
  res.end();
});

/* 给扩展页面注入 store 读取与自动刷新能力，面板无需自己处理跨域/轮询 */
function injectExtBootstrap(html, id) {
  const script = `<script src="/vendor/lit/lit.global.js"></script>`
    + '<script src="/vendor/mathjs/math.js"></script>'
    + '<script src="/vendor/nerdamer/bundle.js"></script>'
    + '<script src="/vendor/chart/chart.umd.js"></script>'
    + '<script>window.mathjs=window.math;</script>'
    + `<script>(function(){var id=${JSON.stringify(id)};window.__ORE_EXTENSION_ID__=id;`
    + 'var seq=0,pending={};'
    + 'function call(method,payload){return new Promise(function(resolve,reject){var rid="r"+(++seq);pending[rid]={resolve:resolve,reject:reject};'
    + 'try{parent.postMessage({__ore_ext:true,id:rid,extId:id,method:method,payload:payload||null},"*");}catch(e){delete pending[rid];reject(e);return;}'
    + 'setTimeout(function(){if(pending[rid]){delete pending[rid];reject(new Error("ore."+method+" 超时"));}},300000);});}'
    + 'window.addEventListener("message",function(e){var d=e.data;if(!d||d.__ore_ext_result!==true||!pending[d.id])return;'
    + 'var p=pending[d.id];delete pending[d.id];if(d.error)p.reject(new Error(d.error));else p.resolve(d.result);});'
    + 'window.ore={id:id,lit:window.Lit,mathjs:window.math,nerdamer:window.nerdamer,'
    + 'requestAI:function(text,opts){var p=Object.assign({},opts||{});p.text=String(text||"");return call("requestAI",p);},'
    + 'openWindow:function(opts){return call("openWindow",opts||{});},'
    + 'openLink:function(url){return call("openLink",{url:String(url||"")});},'
    + 'importJS:function(path,opts){var src=String(path||"");if(!src)return Promise.reject(new Error("importJS 需要文件路径"));'
    + 'var url=/^https?:\\/\\//i.test(src)?src:"/api/workspace/raw?path="+encodeURIComponent(src);'
    + 'if(opts&&opts.module)return import(url);'
    + 'return new Promise(function(resolve,reject){var s=document.createElement("script");s.src=url;s.async=true;s.onload=function(){resolve(window);};s.onerror=function(){reject(new Error("脚本加载失败："+src));};document.head.appendChild(s);});},'
    + 'tailwind:function(extra){var list=[];if(Array.isArray(extra))list=extra;else if(typeof extra==="string")list=extra.split(/\\s+/);'
    + 'if(!list.length){document.querySelectorAll("[class]").forEach(function(el){list=list.concat(String(el.className||"").split(/\\s+/));});}'
    + 'return fetch("/api/tailwind",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({classes:list})})'
    + '.then(function(r){return r.ok?r.text():"";}).then(function(css){if(!css)return"";var st=document.getElementById("ore-ext-tailwind");'
    + 'if(!st){st=document.createElement("style");st.id="ore-ext-tailwind";document.head.appendChild(st);}st.textContent+="\\n"+css;return css;});},'
    + 'pageAction:function(action,payload){return call("pageAction",{action:String(action||""),payload:payload==null?null:payload});},'
    + 'download:function(filename,content,mime){var name=String(filename||"download.txt");var type=mime||"text/plain;charset=utf-8";'
    + 'function send(p){return call("pageAction",{action:"download",payload:p});}'
    + 'try{if(typeof Blob!=="undefined"&&content instanceof Blob){content.arrayBuffer().then(function(buf){return send({filename:name,mime:type,buffer:buf});});return true;}'
    + 'if(typeof ArrayBuffer!=="undefined"&&(content instanceof ArrayBuffer||ArrayBuffer.isView(content))){send({filename:name,mime:type,buffer:content});return true;}'
    + 'send({filename:name,mime:type,text:String(content==null?"":content)});return true;}catch(e){return false;}},'
    + 'emit:function(action,payload){return call("emit",{action:String(action||""),payload:payload==null?null:payload});},'
    + 'getInfo:function(){return call("getInfo",null);},'
    + 'getStore:function(){return fetch("/api/extensions/"+encodeURIComponent(id)+"/store",{cache:"no-store"}).then(function(r){return r.json();});}};'
    + 'var msgHandlers=[],pushHandlers=[],notifyHandlers={};'
    + 'window.ore.log=function(message,opts){var o=opts||{};return fetch("/api/logs",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({message:String(message==null?"":message),level:o.level||"info",source:o.source||("ext:"+id),data:o.data})}).then(function(r){return r.json();}).then(function(j){return (j&&j.entry)||null;});};'
    + 'window.ore.log.write=window.ore.log;'
    + 'window.ore.log.read=function(opts){var o=opts||{};var q="limit="+encodeURIComponent(o.limit||50);if(o.level)q+="&level="+encodeURIComponent(o.level);if(o.source)q+="&source="+encodeURIComponent(o.source);if(o.since)q+="&since="+encodeURIComponent(o.since);return fetch("/api/logs?"+q,{cache:"no-store"}).then(function(r){return r.json();}).then(function(j){return (j&&j.logs)||[];});};'
    + 'window.ore.log.clear=function(){return fetch("/api/logs",{method:"DELETE"}).then(function(r){return r.json();}).then(function(j){return Boolean(j&&j.ok);});};'
    + 'window.ore.updateWidget=function(wid,patch){var p=Object.assign({},patch||{});p.widgetId=String(wid||"");return call("updateWidget",p);};'
    + 'window.ore.notify=function(opts){var o=Object.assign({},opts||{});var cb=o.onClick;delete o.onClick;if(typeof cb==="function"){var key="n"+Math.random().toString(36).slice(2);o.action=key;notifyHandlers[key]=cb;}return call("notify",o);};'
    + 'window.ore.postMessage=function(target,msg){return call("postMessage",{targetWidgetId:String(target||""),action:String((msg&&msg.action)||""),payload:msg?msg.payload:null});};'
    + 'window.ore.pickFile=function(opts){return call("pickFile",opts||{});};'
    + 'window.ore.clipboard={write:function(t){return call("clipboard.write",{text:String(t==null?"":t)});},read:function(){return call("clipboard.read",null).then(function(r){return (r&&r.text)||"";});}};'
    + 'window.ore.onMessage=function(fn){if(typeof fn==="function")msgHandlers.push(fn);return function(){msgHandlers=msgHandlers.filter(function(x){return x!==fn;});};};'
    + 'window.ore.onPush=function(fn){if(typeof fn==="function")pushHandlers.push(fn);return function(){pushHandlers=pushHandlers.filter(function(x){return x!==fn;});};};'
    + 'window.addEventListener("message",function(e){var d=e.data||{};'
    + 'if(d.__ore_widget_msg)msgHandlers.slice().forEach(function(fn){try{fn({from:d.fromWidgetId,action:d.action,payload:d.payload});}catch(err){}});'
    + 'if(d.__ore_widget_push)pushHandlers.slice().forEach(function(fn){try{fn(d.data,d.widget);}catch(err){}});'
    + 'if(d.__ore_notify_click&&d.key&&notifyHandlers[d.key]){try{notifyHandlers[d.key]();}catch(err){}delete notifyHandlers[d.key];}});'
    + 'function cvReq(m,u,b){return fetch(u,{method:m,headers:b?{"Content-Type":"application/json"}:undefined,body:b?JSON.stringify(b):undefined}).then(function(r){return r.json().catch(function(){return {};}).then(function(j){if(!r.ok)throw new Error((j&&j.error)||("HTTP "+r.status));return j;});});}'
    + 'window.ore.canvas={create:function(o){return cvReq("POST","/api/canvas",o||{});},draw:function(id,ops){return cvReq("POST","/api/canvas/"+encodeURIComponent(id)+"/draw",{ops:Array.isArray(ops)?ops:[ops]});},get:function(id){return cvReq("GET","/api/canvas/"+encodeURIComponent(id));},list:function(){return cvReq("GET","/api/canvas").then(function(r){return (r&&r.canvases)||[];});},remove:function(id){return cvReq("DELETE","/api/canvas/"+encodeURIComponent(id)).then(function(r){return Boolean(r&&r.ok);});},imageUrl:function(id,v){return "/api/canvas/"+encodeURIComponent(id)+"/image"+(v?"?v="+encodeURIComponent(v):"");}};'
    + 'window.oreExt=window.ore;'
    + 'var twSent={},twT=null;function twAuto(){var list=[];document.querySelectorAll("[class]").forEach(function(el){String(el.className||"").split(/\\s+/).forEach(function(c){if(c&&!twSent[c]){twSent[c]=1;list.push(c);}});});if(list.length)window.ore.tailwind(list);}'
    + 'function twSched(){if(twT)clearTimeout(twT);twT=setTimeout(twAuto,150);}setTimeout(twSched,0);'
    + 'try{new MutationObserver(twSched).observe(document.documentElement,{subtree:true,childList:true,attributes:true,attributeFilter:["class"]});}catch(e){}'
    + 'function pull(){window.ore.getStore().then(function(d){var s=(d&&d.store!==undefined)?d.store:d;window.__ORE_EXT_STORE__=s;'
    + 'try{window.dispatchEvent(new CustomEvent("ore:store",{detail:s}));}catch(e){}}).catch(function(){});}'
    + 'pull();setInterval(pull,2000);})();</script>';
  if (/<head[^>]*>/i.test(html)) return html.replace(/<head[^>]*>/i, (m) => `${m}\n${script}`);
  if (/<body[^>]*>/i.test(html)) return html.replace(/<body[^>]*>/i, (m) => `${m}\n${script}`);
  return script + html;
}

app.get('/api/extensions/:id/export', asyncRoute(async (req, res) => {
  try {
    const buf = await extensions.exportExtensionZip(req.params.id);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${req.params.id}.zip"`);
    res.send(buf);
  } catch (e) {
    res.status(404).json({ error: e.message });
  }
}));

/* 扩展页面静态资源：仅启用中的扩展可访问 */
const EXT_MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gif': 'image/gif', '.woff': 'font/woff', '.woff2': 'font/woff2',
};
app.get('/extensions/:id/files/*', (req, res) => {
  const ext = extensions.getExtension(req.params.id);
  if (!ext?.enabled) return res.status(404).send('扩展未启用');
  const file = extensions.resolveExtFile(req.params.id, req.params[0] || '');
  if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) return res.status(404).send('文件不存在');
  const mime = EXT_MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
  res.setHeader('Content-Type', mime);
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (mime.startsWith('text/html')) {
    return res.send(injectExtBootstrap(fs.readFileSync(file, 'utf8'), req.params.id));
  }
  res.sendFile(file);
});

/* ----------------------------- 会话 ----------------------------- */
app.get('/api/conversations', (req, res) => res.json(store.listConversations()));

app.post('/api/conversations', (req, res) => {
  const c = store.createConversation(req.body?.title);
  void extensions.emitHook('conversation:create', { conversationId: c.id, conversation: c });
  res.status(201).json(c);
});

app.get('/api/conversations/:id', (req, res) => {
  const c = store.getConversation(req.params.id);
  if (!c) return res.status(404).json({ error: '会话不存在' });
  // 刷新后前端据此判断是否需要重新接上正在生成的流
  res.json({ ...c, generating: activeChats.has(c.id) });
});

/* 服务端权威状态：前端渲染异常 / 刷新后可直接从这里恢复 */
app.get('/api/conversations/:id/live', (req, res) => {
  const c = store.getConversation(req.params.id);
  if (!c) return res.status(404).json({ error: '会话不存在' });
  const state = activeChats.get(c.id);
  res.json({
    id: c.id,
    title: c.title,
    generating: Boolean(state),
    cancelled: Boolean(state?.cancelled),
    messages: c.messages,
    agents: agents.listAgents(c.id),
    windows: widgets.listFloatWidgets(c.id).map((w) => widgets.publicWidget(w)),
    snapshot: state ? state.snapshot() : null,
    ts: new Date().toISOString(),
  });
});

/* 子 agent 视图：状态、轮次、结果、运行输出 */
app.get('/api/conversations/:id/agents', (req, res) => {
  if (!store.getConversation(req.params.id)) return res.status(404).json({ error: '会话不存在' });
  res.json(agents.listAgents(req.params.id));
});

/* 页面上的悬浮窗（刷新后据此恢复）。?all=1 时连同已关闭窗口一并返回，供窗口管理重新打开 */
app.get('/api/conversations/:id/windows', (req, res) => {
  if (!store.getConversation(req.params.id)) return res.status(404).json({ error: '会话不存在' });
  const all = req.query.all === '1';
  const list = all
    ? widgets.listWidgets(req.params.id).filter((w) => w.placement === 'float')
    : widgets.listFloatWidgets(req.params.id);
  res.json(list.map((w) => widgets.publicWidget(w)));
});

/* 本会话窗口回收站（已软删除、可恢复） */
app.get('/api/conversations/:id/trash', (req, res) => {
  if (!store.getConversation(req.params.id)) return res.status(404).json({ error: '会话不存在' });
  res.json(widgets.listTrashedWidgets(req.params.id)
    .filter((w) => w.placement === 'float')
    .map((w) => widgets.publicWidget(w)));
});

/* 本会话所有带 id 的产物：配方图 / SVG / TikZ / 交互界面 / 后台任务 */
app.get('/api/conversations/:id/artifacts', (req, res) => {
  if (!store.getConversation(req.params.id)) return res.status(404).json({ error: '会话不存在' });
  const kind = String(req.query.kind || '');
  let artifacts = listArtifactsForUI(req.params.id);
  if (kind) artifacts = artifacts.filter((a) => a.kind === kind || a.type === kind);
  res.json({
    conversationId: req.params.id,
    kind: kind || 'all',
    count: artifacts.length,
    artifacts,
    ts: new Date().toISOString(),
  });
});

/* 刷新/重连：把新的 SSE 连接接到正在生成的对话上，先发快照再接后续事件 */
app.get('/api/conversations/:id/stream', (req, res) => {
  const c = store.getConversation(req.params.id);
  if (!c) return res.status(404).json({ error: '会话不存在' });
  sseHeaders(res);
  const state = activeChats.get(c.id);
  if (!state) {
    res.write(`data: ${JSON.stringify({ type: 'idle' })}\n\n`);
    res.end();
    return;
  }
  state.subscribers.add(res);
  res.on('close', () => { state.subscribers.delete(res); });
  res.write(`data: ${JSON.stringify({ type: 'resume', ...state.snapshot() })}\n\n`);
});

/* 用户主动停止：中止上游请求，保存已生成的部分 */
app.post('/api/conversations/:id/stop', (req, res) => {
  const state = activeChats.get(req.params.id);
  if (!state) return res.json({ ok: true, stopped: false });
  state.cancelled = true;
  state.controller.abort(new Error('用户已停止生成'));
  agents.stopConversation(req.params.id);
  // 立刻释放会话锁，避免停止后立刻发消息仍提示“正在生成中”
  if (activeChats.get(req.params.id) === state) activeChats.delete(req.params.id);
  // 保存已生成的部分（包括只有思考内容或界面/工具的情况），避免停止后刷新丢失
  const hasPartial = state.full || state.reasoning
    || state.uiWidgets.length || state.mathItems.length || state.toolRuns.length;
  if (!state.saved && hasPartial) {
    state.saved = true;
    try {
      store.appendMessage(req.params.id, 'assistant', state.full || '', {
        ...(state.reasoning ? { reasoning: state.reasoning } : {}),
        ...(state.uiWidgets.length ? { ui: state.uiWidgets } : {}),
        ...(state.mathItems.length ? { math: state.mathItems } : {}),
        ...(state.toolRuns.length ? { tools: state.toolRuns } : {}),
        ...(state.full ? svgMeta(state.full) : {}),
        interrupted: true,
      });
    } catch { /* ignore */ }
  }
  res.json({ ok: true, stopped: true });
});

app.patch('/api/conversations/:id', (req, res) => {
  const c = store.renameConversation(req.params.id, req.body?.title || '未命名');
  if (!c) return res.status(404).json({ error: '会话不存在' });
  res.json(c);
});

app.delete('/api/conversations/:id', (req, res) => {
  res.json({ ok: store.deleteConversation(req.params.id) });
});

app.post('/api/conversations/:id/clear', (req, res) => {
  res.json({ ok: store.clearMessages(req.params.id) });
});

app.post('/api/conversations/:id/regenerate', (req, res) => {
  if (!store.getConversation(req.params.id)) return res.status(404).json({ error: '会话不存在' });
  res.json({ ok: store.removeLastAssistant(req.params.id) });
});

/* 手动压缩工具调用历史：忽略自动压缩开关与轮次间隔，立即仅保留最近 10 轮明细 */
app.post('/api/conversations/:id/compact', asyncRoute(async (req, res) => {
  if (!store.getConversation(req.params.id)) return res.status(404).json({ error: '会话不存在' });
  const result = await history.compactToolHistory(req.params.id, { force: true });
  res.json({ ok: true, ...(result || {}) });
}));

/* ----------------------------- 对话 ----------------------------- */
app.post('/api/conversations/:id/chat', asyncRoute(async (req, res) => {
  const c = store.getConversation(req.params.id);
  if (!c) return res.status(404).json({ error: '会话不存在' });
  const previous = activeChats.get(c.id);
  if (previous?.cancelled) activeChats.delete(c.id);
  if (activeChats.has(c.id)) {
    return res.status(409).json({ error: '该会话正在生成中，请等待完成或先停止' });
  }
  const text = String(req.body?.content ?? '').trim();

  const s = getSettings();
  const useStream = req.body?.stream !== undefined
    ? Boolean(req.body.stream)
    : String(s.STREAM ?? 'true') !== 'false';

  const attachments = (Array.isArray(req.body?.attachments) ? req.body.attachments : [])
    .filter((a) => a && typeof a.file === 'string' && a.file === path.basename(a.file))
    .slice(0, 6)
    .map((a) => {
      const out = {
        file: a.file,
        name: String(a.name || a.file).slice(0, 120),
        type: String(a.type || '').slice(0, 80),
        size: Number(a.size) || 0,
        url: `/uploads/${a.file}`,
        workspacePath: `upload/${a.file}`,
      };
      const id = String(a.id || '').trim().slice(0, 64);
      if (id) out.id = id;
      const expiresAt = String(a.expiresAt || '').trim().slice(0, 40);
      if (expiresAt) out.expiresAt = expiresAt;
      return out;
    });
  if (!text && !attachments.length) return res.status(400).json({ error: '消息不能为空' });
  // 编辑重发：先删掉原提问及其后续消息，再按新内容写入一条用户消息
  const replaceMessageId = String(req.body?.replaceMessageId || '');
  if (replaceMessageId && !store.truncateFrom(c.id, replaceMessageId)) {
    return res.status(404).json({ error: '要替换的消息不存在' });
  }
  const historyMessages = c.messages.map(({ role, content, attachments: att, ask }) => ({ role, content, attachments: att, ask }));
  const userMsg = store.appendMessage(c.id, 'user', text, attachments.length ? { attachments } : {});
  // 上一轮非阻塞 UI 的回调，以及本会话已有组件，注入给模型
  const uiContext = {
    callbacks: widgets.takePendingCallbacks(c.id),
    widgets: widgets.listWidgets(c.id).filter((w) => w.status !== 'closed').map((w) => ({
      id: w.id, title: w.title, template: w.template, mode: w.mode, status: w.status,
      placement: w.placement || 'inline',
    })),
  };
  const messages = buildMessages(historyMessages, text, s.EXTRA_SYSTEM_PROMPT, attachments, uiContext);
  // 上一轮结束后子 agent 发回的消息，在下一次对话开始时补进上下文
  const pendingAgent = agents.takeMessages(c.id, 'main');
  if (pendingAgent.length) messages.push({ role: 'user', content: agents.formatMessages(pendingAgent) });
  const pendingExt = takeExtEvents(c.id);
  if (pendingExt.length) messages.push({ role: 'user', content: formatExtEvents(pendingExt) });

  if (!useStream) {
    const abort = new AbortController();
    res.on('close', () => { if (!res.writableEnded) abort.abort(); });
    const content = await chat({ messages, signal: abort.signal });
    if (abort.signal.aborted) return;
    const assistant = store.appendMessage(c.id, 'assistant', content);
    return res.json({ user: userMsg, message: assistant });
  }

  sseHeaders(res);

  // 生成与 HTTP 连接解耦：连接断开只移除订阅者，不中止生成；刷新后可以重新接上
  const state = createChatState(c.id);
  state.subscribers.add(res);
  activeChats.set(c.id, state);
  const { uiWidgets, mathItems, toolRuns } = state;
  let full = '';
  let reasoning = '';
  const send = (obj) => {
    if (obj.type !== 'delta' && obj.type !== 'reasoning') flushChatStream(state);
    chatBroadcast(state, obj);
  };
  send({ type: 'start', user: userMsg });
  void extensions.emitHook('chat:start', { conversationId: c.id, content: userMsg.content, message: userMsg });
  void extensions.emitHook('message:user', { conversationId: c.id, message: userMsg });

  // 长时间等待工具（尤其是阻塞式 UI）时保持连接，避免代理按空闲超时断开
  const heartbeat = setInterval(() => chatHeartbeat(state), 15000);
  const abort = state.controller;
  res.on('close', () => { state.subscribers.delete(res); });

  const toolCtx = {
    conversationId: c.id,
    send,
    uiWidgets,
    mathItems,
    waitForUi: (widgetId, opts) => waitForUi(widgetId, { ...opts, signal: abort.signal }),
    requestShell: async (command, mode, meta = {}) => {
      const id = `shell_${store.uid()}`;
      send({ type: 'shell_ask', id, command, mode, ...(meta || {}) });
      const r = await waitForShell(id, { signal: abort.signal });
      return r.approved === true;
    },
  };
  const uiMeta = () => (uiWidgets.length ? { ui: uiWidgets } : {});
  const mathMeta = () => (mathItems.length ? { math: mathItems } : {});
  const toolMeta = () => (toolRuns.length ? { tools: toolRuns } : {});

  try {
    let tools;
    if (s.ENABLE_TOOLS) {
      const base = TOOL_DEFS;
      let mcpDefs = [];
      try { mcpDefs = await mcp.toolDefsForChat(); } catch { mcpDefs = []; }
      tools = [...base, ...mcpDefs];
    }
    let convo = messages;
    let roundLimit = s.MAX_TOOL_ROUNDS || 120;
    const roundChunk = Math.max(10, Number(s.MAX_TOOL_ROUNDS) || 120);
    for (let round = 0; round < roundLimit; round += 1) {
      if (abort.signal.aborted) break;
      // 子 agent 在运行中发来的消息，在下一轮模型调用前注入
      const incoming = agents.takeMessages(c.id, 'main');
      if (incoming.length) {
        convo = [...convo, { role: 'user', content: agents.formatMessages(incoming) }];
      }
      const extEvents = takeExtEvents(c.id);
      if (extEvents.length) {
        convo = [...convo, { role: 'user', content: formatExtEvents(extEvents) }];
      }
      let calls = [];
      // 本轮流式工具调用占位：模型边生成参数边推给前端
      const pendingToolRuns = new Map();
      const pendingSentAt = {};
      const run = (withTools) => chat({
        messages: convo,
        tools: withTools ? tools : undefined,
        signal: abort.signal,
        onDelta: (d) => { full += d; state.full = full; queueChatStream(state, 'delta', d); },
        onReasoning: (d) => { reasoning += d; state.reasoning = reasoning; queueChatStream(state, 'reasoning', d); },
        onToolCalls: (tc) => { calls = tc; },
        onToolDelta: (partial) => {
          const now = Date.now();
          for (const p of partial) {
            const idx = Number.isInteger(p.index) ? p.index : 0;
            let rec = pendingToolRuns.get(idx);
            if (!rec) {
              rec = {
                id: `call_r${round}_${idx}`,
                name: p.name || '',
                arguments: p.arguments || '',
                args: {},
                status: 'running',
                streaming: true,
                startedAt: new Date().toISOString(),
              };
              pendingToolRuns.set(idx, rec);
              toolRuns.push(rec);
              pendingSentAt[idx] = now;
              send({ type: 'tool', tool: rec });
              continue;
            }
            rec.name = p.name || rec.name;
            rec.arguments = p.arguments || '';
            // 参数是逐字符增长的，节流后再发，避免把 SSE 刷爆
            if (now - (pendingSentAt[idx] || 0) < 80) continue;
            pendingSentAt[idx] = now;
            send({ type: 'tool_update', tool: rec });
          }
        },
      });
      let turn;
      try {
        turn = await run(Boolean(tools));
      } catch (e) {
        // 上游不支持 tools 时自动降级，避免整个对话不可用
        if (tools && /tool|function|unsupported|invalid/i.test(e?.message || '')) {
          calls = [];
          pendingToolRuns.forEach((rec) => {
            rec.streaming = false;
            rec.status = 'error';
            rec.result = '上游不支持工具调用';
            send({ type: 'tool_update', tool: rec });
          });
          pendingToolRuns.clear();
          turn = await run(false);
        } else {
          throw e;
        }
      }
      if (!calls.length) break;

      calls = calls.map((c, i) => ({ ...c, id: c.id || `call_${round}_${i}` }));
      // 清理没有进入最终调用列表的流式占位
      pendingToolRuns.forEach((rec, idx) => {
        if (idx >= calls.length) {
          pendingToolRuns.delete(idx);
          rec.streaming = false;
          rec.status = 'error';
          rec.result = '工具调用未完成';
          send({ type: 'tool_update', tool: rec });
        }
      });
      const toolMessages = [];
      for (let i = 0; i < calls.length; i += 1) {
        const call = calls[i];
        const name = call.function?.name || '';
        let args = {};
        try { args = JSON.parse(call.function?.arguments || '{}'); } catch { /* ignore */ }
        // 复用流式阶段已显示的卡片，避免同一工具出现两张卡
        let runRecord = pendingToolRuns.get(i);
        if (runRecord) {
          pendingToolRuns.delete(i);
          runRecord.name = name || runRecord.name;
          runRecord.arguments = call.function?.arguments || runRecord.arguments || '';
          runRecord.args = args;
          runRecord.streaming = false;
          runRecord.status = 'running';
          send({ type: 'tool_update', tool: runRecord });
        } else {
          runRecord = {
            id: `call_r${round}_${i}`,
            name,
            arguments: call.function?.arguments || '',
            args,
            status: 'running',
            startedAt: new Date().toISOString(),
          };
          toolRuns.push(runRecord);
          send({ type: 'tool', tool: runRecord });
        }
        const began = Date.now();

        // ask_user：阻塞本轮，回答后把答案作为工具结果继续，而不是开启新一轮
        if (name === 'ask_user') {
          const question = String(args?.question || '请补充信息').slice(0, 2000);
          const options = normalizeAskOptions(args?.options);
          const askId = `ask_${store.uid()}`;
          const content = [turn, question].filter(Boolean).join('\n\n');
          runRecord.result = '等待用户回答…';
          send({ type: 'tool_update', tool: runRecord });
          const assistant = store.appendMessage(c.id, 'assistant', content, {
            reasoning: reasoning || undefined,
            ask: { id: askId, question, options, answered: false },
            ...uiMeta(),
            ...mathMeta(),
            ...toolMeta(),
          });
          send({ type: 'ask', message: assistant });
          state.saved = true; // 提问前的文字已存入 ask 消息，停止时不要重复保存
          // 提问前的组件/工具卡片已经挂在这条消息上，续写阶段不要重复渲染
          uiWidgets.length = 0;
          mathItems.length = 0;
          toolRuns.length = 0;

          const res = await waitForAsk(askId, { timeoutMs: 10 * 60 * 1000, signal: abort.signal });
          if (res.aborted) return;
          if (res.timeout) {
            store.updateMessage(c.id, assistant.id, { ask: { ...assistant.ask, timedOut: true } });
            runRecord.status = 'error';
            runRecord.result = '等待回答超时';
            runRecord.ms = Date.now() - began;
            send({ type: 'tool_update', tool: runRecord });
            send({ type: 'ask_timeout', id: assistant.id });
            return;
          }
          const answer = String(res.answer || '').slice(0, 4000);
          const updated = store.updateMessage(c.id, assistant.id, {
            ask: { ...assistant.ask, answered: true, answer },
          });
          runRecord.status = 'done';
          runRecord.result = `用户回答：${answer}`;
          runRecord.ms = Date.now() - began;
          send({ type: 'ask_answer', id: assistant.id, message: updated });
          send({ type: 'tool_update', tool: runRecord });
          toolMessages.push({ role: 'tool', tool_call_id: call.id, content: `用户回答：${answer}` });
          // 提问前的文字已写入独立消息，后续输出放进新的气泡
          full = '';
          reasoning = '';
          state.full = '';
          state.reasoning = '';
          state.saved = false;
          send({ type: 'continue' });
          continue;
        }

        let content;
        try {
          void extensions.emitHook('tool:before', {
            conversationId: c.id, name, args, id: call.id,
          });
          content = mcp.isMcpTool(name)
            ? await mcp.runTool(name, args)
            : await executeTool(name, args, toolCtx);
        } catch (e) {
          content = `工具 ${name} 执行失败：${e?.message || e}`;
        }
        runRecord.status = /^工具 \S* 执行失败/.test(content) ? 'error' : 'done';
        runRecord.result = content;
        runRecord.ms = Date.now() - began;
        void extensions.emitHook('tool:after', {
          conversationId: c.id, name, args, result: content,
          status: runRecord.status, ms: runRecord.ms, id: call.id,
        });
        send({ type: 'tool_update', tool: runRecord });
        toolMessages.push({ role: 'tool', tool_call_id: call.id, content });
      }
      convo = [
        ...convo,
        { role: 'assistant', content: turn || null, tool_calls: calls },
        ...toolMessages,
      ];

      // 达到工具调用轮次上限：不直接中断，先询问用户是否继续
      if (round + 1 >= roundLimit && toolMessages.length) {
        const askId = `ask_${store.uid()}`;
        const question = `已达到工具调用轮次上限（${roundLimit} 轮），任务可能还没完成。是否继续执行？`;
        const content = [full, question].filter(Boolean).join('\n\n');
        const notice = store.appendMessage(c.id, 'assistant', content, {
          reasoning: reasoning || undefined,
          ask: {
            id: askId, question,
            options: normalizeAskOptions(['继续执行', '结束']),
            answered: false, limitRounds: roundLimit,
          },
          ...uiMeta(), ...mathMeta(), ...toolMeta(),
        });
        send({ type: 'ask', message: notice });
        state.saved = true;
        uiWidgets.length = 0;
        mathItems.length = 0;
        toolRuns.length = 0;
        const res = await waitForAsk(askId, { timeoutMs: 10 * 60 * 1000, signal: abort.signal });
        if (res.aborted) return;
        if (res.timeout) {
          store.updateMessage(c.id, notice.id, { ask: { ...notice.ask, timedOut: true } });
          send({ type: 'ask_timeout', id: notice.id });
          return;
        }
        const answer = String(res.answer || '').slice(0, 4000);
        const updated = store.updateMessage(c.id, notice.id, {
          ask: { ...notice.ask, answered: true, answer },
        });
        send({ type: 'ask_answer', id: notice.id, message: updated });
        const yes = /继续|继续执行|是|yes|ok|go/i.test(answer)
          && !/不|否|结束|停止|no/i.test(answer);
        if (!yes) return;
        roundLimit += roundChunk;
        convo = [...convo, { role: 'user', content: '用户选择继续，请接着完成剩余任务。' }];
        full = '';
        reasoning = '';
        state.full = '';
        state.reasoning = '';
        state.saved = false;
        send({ type: 'continue' });
      }
    }
    if (!state.cancelled) {
      const assistant = store.appendMessage(c.id, 'assistant', full, {
        ...(reasoning ? { reasoning } : {}),
        ...uiMeta(),
        ...mathMeta(),
        ...toolMeta(),
        ...svgMeta(full),
      });
      state.saved = true;
      send({ type: 'done', message: assistant });
      void extensions.emitHook('chat:done', { conversationId: c.id, message: assistant });
      void extensions.emitHook('message:assistant', { conversationId: c.id, message: assistant });
      // 每隔 N 轮压缩较早的工具调用明细，避免历史文件无限膨胀
      void history.maybeCompactToolHistory(c.id).catch(() => {});
    }
  } catch (e) {
    // 流式工具调用没等到执行就中断：收尾，避免卡片永远停在「生成参数…」
    for (const rec of toolRuns) {
      if (!rec.streaming) continue;
      rec.streaming = false;
      rec.status = 'error';
      rec.result = abort.signal.aborted ? '已中断' : '工具调用未完成';
    }
    const hasPartial = full || reasoning || uiWidgets.length || mathItems.length || toolRuns.length;
    if (!state.cancelled && hasPartial && !state.saved) {
      state.saved = true;
      store.appendMessage(c.id, 'assistant', full || '', {
        ...(reasoning ? { reasoning } : {}),
        ...uiMeta(),
        ...mathMeta(),
        ...toolMeta(),
        ...(full ? svgMeta(full) : {}),
      });
      void history.maybeCompactToolHistory(c.id).catch(() => {});
    }
    if (state.cancelled || abort.signal.aborted) send({ type: 'aborted' });
    else {
      send({ type: 'error', error: e?.message || String(e) });
      void extensions.emitHook('chat:error', { conversationId: c.id, error: e?.message || String(e) });
    }
  } finally {
    flushChatStream(state);
    clearInterval(heartbeat);
    if (activeChats.get(c.id) === state) activeChats.delete(c.id);
    for (const sub of [...state.subscribers]) {
      try { sub.end(); } catch { /* ignore */ }
    }
    state.subscribers.clear();
    try { res.end(); } catch { /* ignore */ }
  }
}));

/* ----------------------------- 渲染 ----------------------------- */
app.post('/api/render', asyncRoute(async (req, res) => {
  const src = String(req.body?.source ?? '').trim();
  if (!src) return res.status(400).json({ error: 'source 不能为空' });
  res.json(await renderLatex(src, { force: Boolean(req.body?.force) }));
}));

app.post('/api/render-message', asyncRoute(async (req, res) => {
  res.json(await renderMessage(req.body?.content ?? '', {
    force: Boolean(req.body?.force),
    deferLatex: Boolean(req.body?.deferLatex),
  }));
}));

/* ----------------------------- 兜底 ----------------------------- */
app.use('/api', (req, res) => res.status(404).json({ error: 'API 不存在' }));
// SPA fallback：非 /api 路径返回 Vite 构建入口
app.get('*', (req, res) => {
  const index = path.join(PATHS.dist, 'index.html');
  if (fs.existsSync(index)) {
    res.setHeader('Cache-Control', 'no-store');
    return res.sendFile(index);
  }
  res.status(503).type('text/html; charset=utf-8').send(
    '<h2>前端尚未构建</h2><p>请先运行 <code>./setup.sh</code>（或 <code>npm install &amp;&amp; npm run build</code>），然后重启服务。</p>',
  );
});
app.use((err, req, res, _next) => {
  console.error('[error]', err);
  res.status(500).json({ error: err?.message || '服务内部错误' });
});

const s = getSettings();
const server = app.listen(s.PORT, s.HOST, () => {
  const tc = detectToolchain(true);
  console.log('\n  AI LaTeX Studio');
  console.log(`  ➜  本地访问:  http://localhost:${s.PORT}`);
  console.log(`  ➜  AI 模型 :  ${s.OPENAI_MODEL}  (${s.OPENAI_BASE_URL})`);
  const texName = tc.engine === 'node-tectonic'
    ? `node-tectonic ${tc.version}`
    : `${tc.tex}${tc.version ? ` ${tc.version}` : ''}`;
  const texLabel = tc.ready
    ? `${texName} + ${tc.conv}（TikZ/neuralnetwork 可用）`
    : '未检测到，图形以源码展示；Termux 可运行 pkg install tectonic poppler';
  console.log(`  ➜  TeX 引擎:  ${texLabel}`);
  console.log(`  ➜  前端    :  ${distReady ? 'React + Showdown + Ore UI（dist/ 已构建）' : '尚未构建，请先运行 ./setup.sh'}\n`);

  // npm start 启动后自动检查更新（不阻塞启动）；前端轮询本结果提示用户选择更新
  setTimeout(() => {
    if (startupCheckStarted) return;
    startupCheckStarted = true;
    console.log('  正在检查更新…');
    updater.checkUpdate()
      .then((r) => {
        startupCheck = { ...r, checkedAt: Date.now() };
        if (r?.available) console.log(`  发现 ${r.behind} 个新提交，可在前端选择更新`);
        else if (r?.disabled) console.log(`  跳过更新检查：${r.reason}`);
        else console.log('  已是最新版本');
      })
      .catch((e) => {
        startupCheck = { ok: false, error: e?.message || String(e), checkedAt: Date.now() };
        console.log(`  更新检查失败：${e?.message || e}`);
      });
  }, 6000);
});

process.on('SIGINT', () => server.close(() => process.exit(0)));
process.on('SIGTERM', () => server.close(() => process.exit(0)));
