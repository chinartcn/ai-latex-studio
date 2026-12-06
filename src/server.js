import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { PATHS, getSettings, publicSettings, updateSettings, loadSkill } from './config.js';
import * as store from './store.js';
import * as memory from './memory.js';
import { chat, buildMessages } from './ai.js';
import { TOOL_DEFS, executeTool } from './tools.js';
import * as workspace from './workspace.js';
import * as widgets from './widgets.js';
import { renderMessage, renderLatex, detectToolchain, parseBlocks } from './render.js';
import * as jobs from './jobs.js';
import * as agents from './agents.js';
import * as extensions from './extensions.js';

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '30mb' }));

store.ensureDirs();
fs.mkdirSync(PATHS.uploads, { recursive: true });
workspace.ensureWorkspace();
widgets.ensureWidgetsDir();
jobs.markInterruptedJobs();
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
if (distReady) app.use(express.static(PATHS.dist, { index: false, maxAge: 0 }));
app.use('/uploads', express.static(PATHS.uploads, { index: false, maxAge: 0 }));
app.use('/vendor/katex', express.static(path.join(PATHS.root, 'node_modules', 'katex', 'dist'), {
  index: false,
  maxAge: '7d',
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

app.get('/api/settings', (req, res) => res.json(publicSettings()));
app.put('/api/settings', (req, res) => res.json(updateSettings(req.body || {})));
app.get('/api/skill', (req, res) => res.type('text/markdown; charset=utf-8').send(loadSkill()));

/* ----------------------------- 上传 ----------------------------- */
app.post('/api/upload', asyncRoute(async (req, res) => {
  const name = String(req.body?.name || 'file').slice(0, 120);
  const type = String(req.body?.type || 'application/octet-stream').slice(0, 80);
  const raw = String(req.body?.data || '');
  const base64 = raw.includes(',') ? raw.slice(raw.indexOf(',') + 1) : raw;
  const buf = Buffer.from(base64, 'base64');
  if (!buf.length) return res.status(400).json({ error: '文件内容为空' });
  if (buf.length > 20 * 1024 * 1024) return res.status(413).json({ error: '文件不能超过 20MB' });
  const ext = (path.extname(name) || '').slice(0, 12).replace(/[^.a-zA-Z0-9]/g, '');
  const file = `${store.uid()}${ext}`;
  fs.writeFileSync(path.join(PATHS.uploads, file), buf);
  res.status(201).json({ id: store.uid(), file, name, type, size: buf.length, url: `/uploads/${file}` });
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
  res.setHeader('Content-Type', EXT_MIME[path.extname(file).toLowerCase()] || 'application/octet-stream');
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

/* 页面上的悬浮窗（刷新后据此恢复） */
app.get('/api/conversations/:id/windows', (req, res) => {
  if (!store.getConversation(req.params.id)) return res.status(404).json({ error: '会话不存在' });
  res.json(widgets.listFloatWidgets(req.params.id).map((w) => widgets.publicWidget(w)));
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
    .map((a) => ({
      file: a.file,
      name: String(a.name || a.file).slice(0, 120),
      type: String(a.type || '').slice(0, 80),
      size: Number(a.size) || 0,
      url: `/uploads/${a.file}`,
    }));
  if (!text && !attachments.length) return res.status(400).json({ error: '消息不能为空' });
  const history = c.messages.map(({ role, content, attachments: att, ask }) => ({ role, content, attachments: att, ask }));
  const userMsg = store.appendMessage(c.id, 'user', text, attachments.length ? { attachments } : {});
  // 上一轮非阻塞 UI 的回调，以及本会话已有组件，注入给模型
  const uiContext = {
    callbacks: widgets.takePendingCallbacks(c.id),
    widgets: widgets.listWidgets(c.id).filter((w) => w.status !== 'closed').map((w) => ({
      id: w.id, title: w.title, template: w.template, mode: w.mode, status: w.status,
      placement: w.placement || 'inline',
    })),
  };
  const messages = buildMessages(history, text, s.EXTRA_SYSTEM_PROMPT, attachments, uiContext);
  // 上一轮结束后子 agent 发回的消息，在下一次对话开始时补进上下文
  const pendingAgent = agents.takeMessages(c.id, 'main');
  if (pendingAgent.length) messages.push({ role: 'user', content: agents.formatMessages(pendingAgent) });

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
  const send = (obj) => chatBroadcast(state, obj);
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
    requestShell: async (command, mode) => {
      const id = `shell_${store.uid()}`;
      send({ type: 'shell_ask', id, command, mode });
      const r = await waitForShell(id, { signal: abort.signal });
      return r.approved === true;
    },
  };
  const uiMeta = () => (uiWidgets.length ? { ui: uiWidgets } : {});
  const mathMeta = () => (mathItems.length ? { math: mathItems } : {});
  const toolMeta = () => (toolRuns.length ? { tools: toolRuns } : {});

  try {
    const tools = s.ENABLE_TOOLS
      ? TOOL_DEFS.filter((t) => t?.function?.name !== 'shell' || s.SHELL_ENABLED)
      : undefined;
    let convo = messages;
    const maxRounds = s.MAX_TOOL_ROUNDS || 60;
    for (let round = 0; round < maxRounds; round += 1) {
      if (abort.signal.aborted) break;
      // 子 agent 在运行中发来的消息，在下一轮模型调用前注入
      const incoming = agents.takeMessages(c.id, 'main');
      if (incoming.length) {
        convo = [...convo, { role: 'user', content: agents.formatMessages(incoming) }];
      }
      let calls = [];
      const run = (withTools) => chat({
        messages: convo,
        tools: withTools ? tools : undefined,
        signal: abort.signal,
        onDelta: (d) => { full += d; state.full = full; send({ type: 'delta', delta: d }); },
        onReasoning: (d) => { reasoning += d; state.reasoning = reasoning; send({ type: 'reasoning', delta: d }); },
        onToolCalls: (tc) => { calls = tc; },
      });
      let turn;
      try {
        turn = await run(Boolean(tools));
      } catch (e) {
        // 上游不支持 tools 时自动降级，避免整个对话不可用
        if (tools && /tool|function|unsupported|invalid/i.test(e?.message || '')) {
          calls = [];
          turn = await run(false);
        } else {
          throw e;
        }
      }
      if (!calls.length) break;

      calls = calls.map((c, i) => ({ ...c, id: c.id || `call_${round}_${i}` }));
      const toolMessages = [];
      for (const call of calls) {
        const name = call.function?.name || '';
        let args = {};
        try { args = JSON.parse(call.function?.arguments || '{}'); } catch { /* ignore */ }
        const runRecord = {
          id: call.id,
          name,
          arguments: call.function?.arguments || '',
          args,
          status: 'running',
          startedAt: new Date().toISOString(),
        };
        toolRuns.push(runRecord);
        send({ type: 'tool', tool: runRecord });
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
          content = await executeTool(name, args, toolCtx);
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
    }
  } catch (e) {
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
    }
    if (state.cancelled || abort.signal.aborted) send({ type: 'aborted' });
    else {
      send({ type: 'error', error: e?.message || String(e) });
      void extensions.emitHook('chat:error', { conversationId: c.id, error: e?.message || String(e) });
    }
  } finally {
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
  if (fs.existsSync(index)) return res.sendFile(index);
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
});

process.on('SIGINT', () => server.close(() => process.exit(0)));
process.on('SIGTERM', () => server.close(() => process.exit(0)));
