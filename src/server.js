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
import { renderMessage, renderLatex, detectToolchain } from './render.js';

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '30mb' }));

store.ensureDirs();
fs.mkdirSync(PATHS.uploads, { recursive: true });
workspace.ensureWorkspace();
widgets.ensureWidgetsDir();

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

// 前端由 Vite 构建到 dist/：React + Showdown + KaTeX + oreui-web 全部打包进产物
const distReady = fs.existsSync(path.join(PATHS.dist, 'index.html'));
if (distReady) app.use(express.static(PATHS.dist, { index: false, maxAge: 0 }));
app.use('/uploads', express.static(PATHS.uploads, { index: false, maxAge: 0 }));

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
  const m = memory.addMemory(req.body?.content, req.body?.tags);
  if (!m) return res.status(400).json({ error: '记忆内容不能为空' });
  res.status(201).json(m);
});
app.delete('/api/memories/:id', (req, res) => res.json({ ok: memory.deleteMemory(req.params.id) }));

/* ----------------------------- 页面 UI ----------------------------- */
app.get('/api/widgets/:id', (req, res) => {
  const w = widgets.getWidget(req.params.id);
  if (!w) return res.status(404).json({ error: '组件不存在' });
  res.json(widgets.publicWidget(w));
});

app.post('/api/ui/callback', (req, res) => {
  const widgetId = String(req.body?.widgetId || '');
  const action = String(req.body?.action || '');
  const payload = req.body?.payload ?? null;
  if (!widgets.getWidget(widgetId)) return res.status(404).json({ error: '组件不存在' });
  // 阻塞式组件正在等待：直接唤醒本轮对话，不再重复记入待交付队列
  const pending = pendingUi.get(widgetId);
  if (pending) {
    pending.resolve({ action, payload });
    return res.json({ ok: true });
  }
  const saved = widgets.addCallback(widgetId, action, payload);
  res.json({ ok: true, widget: widgets.publicWidget(saved.widget) });
});

/* ----------------------------- 会话 ----------------------------- */
app.get('/api/conversations', (req, res) => res.json(store.listConversations()));

app.post('/api/conversations', (req, res) => {
  const c = store.createConversation(req.body?.title);
  res.status(201).json(c);
});

app.get('/api/conversations/:id', (req, res) => {
  const c = store.getConversation(req.params.id);
  if (!c) return res.status(404).json({ error: '会话不存在' });
  res.json(c);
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
  const history = c.messages.map(({ role, content, attachments: att }) => ({ role, content, attachments: att }));
  const userMsg = store.appendMessage(c.id, 'user', text, attachments.length ? { attachments } : {});
  // 上一轮非阻塞 UI 的回调，以及本会话已有组件，注入给模型
  const uiContext = {
    callbacks: widgets.takePendingCallbacks(c.id),
    widgets: widgets.listWidgets(c.id).map((w) => ({
      id: w.id, title: w.title, template: w.template, mode: w.mode, status: w.status,
    })),
  };
  const messages = buildMessages(history, text, s.EXTRA_SYSTEM_PROMPT, attachments, uiContext);

  if (!useStream) {
    const content = await chat({ messages });
    const assistant = store.appendMessage(c.id, 'assistant', content);
    return res.json({ user: userMsg, message: assistant });
  }

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  // 关闭 Nginx / 反向代理的响应缓冲，确保 token 逐个到达浏览器
  res.setHeader('X-Accel-Buffering', 'no');
  res.socket?.setNoDelay?.(true);
  res.flushHeaders?.();

  let full = '';
  let reasoning = '';
  const uiWidgets = [];
  const toolRuns = [];
  const send = (obj) => { try { res.write(`data: ${JSON.stringify(obj)}\n\n`); } catch { /* client gone */ } };
  send({ type: 'start', user: userMsg });

  // 长时间等待工具（尤其是阻塞式 UI）时保持连接，避免代理按空闲超时断开
  const heartbeat = setInterval(() => {
    try { res.write(': ping\n\n'); } catch { /* client gone */ }
  }, 15000);

  // 客户端断开时取消正在等待的阻塞式 UI，避免挂起到超时
  const abort = new AbortController();
  res.on('close', () => { if (!res.writableEnded) abort.abort(); });

  const toolCtx = {
    conversationId: c.id,
    send,
    uiWidgets,
    waitForUi: (widgetId, opts) => waitForUi(widgetId, { ...opts, signal: abort.signal }),
  };
  const uiMeta = () => (uiWidgets.length ? { ui: uiWidgets } : {});
  const toolMeta = () => (toolRuns.length ? { tools: toolRuns } : {});

  try {
    const tools = s.ENABLE_TOOLS ? TOOL_DEFS : undefined;
    let convo = messages;
    const maxRounds = s.MAX_TOOL_ROUNDS || 20;
    for (let round = 0; round < maxRounds; round += 1) {
      let calls = [];
      const run = (withTools) => chat({
        messages: convo,
        tools: withTools ? tools : undefined,
        onDelta: (d) => { full += d; send({ type: 'delta', delta: d }); },
        onReasoning: (d) => { reasoning += d; send({ type: 'reasoning', delta: d }); },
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

      const ask = calls.find((c) => c.function?.name === 'ask_user');
      if (ask) {
        let args = {};
        try { args = JSON.parse(ask.function?.arguments || '{}'); } catch { /* ignore */ }
        const question = String(args.question || '请补充信息').slice(0, 2000);
        const options = (Array.isArray(args.options) ? args.options : [])
          .map((o) => String(o).slice(0, 200)).slice(0, 4);
        const content = [turn, question].filter(Boolean).join('\n\n');
        const assistant = store.appendMessage(c.id, 'assistant', content, {
          reasoning: reasoning || undefined,
          ask: { question, options },
          ...uiMeta(),
          ...toolMeta(),
        });
        send({ type: 'ask', message: assistant });
        return;
      }

      calls = calls.map((c, i) => ({ ...c, id: c.id || `call_${round}_${i}` }));
      const toolMessages = [];
      for (const c of calls) {
        const name = c.function?.name || '';
        let args = {};
        try { args = JSON.parse(c.function?.arguments || '{}'); } catch { /* ignore */ }
        const runRecord = {
          id: c.id,
          name,
          arguments: c.function?.arguments || '',
          args,
          status: 'running',
          startedAt: new Date().toISOString(),
        };
        toolRuns.push(runRecord);
        send({ type: 'tool', tool: runRecord });
        const began = Date.now();
        let content;
        try {
          content = await executeTool(name, args, toolCtx);
        } catch (e) {
          content = `工具 ${name} 执行失败：${e?.message || e}`;
        }
        runRecord.status = /^工具 \S* 执行失败/.test(content) ? 'error' : 'done';
        runRecord.result = content;
        runRecord.ms = Date.now() - began;
        send({ type: 'tool_update', tool: runRecord });
        toolMessages.push({ role: 'tool', tool_call_id: c.id, content });
      }
      convo = [
        ...convo,
        { role: 'assistant', content: turn || null, tool_calls: calls },
        ...toolMessages,
      ];
    }
    const assistant = store.appendMessage(c.id, 'assistant', full, {
      ...(reasoning ? { reasoning } : {}),
      ...uiMeta(),
      ...toolMeta(),
    });
    send({ type: 'done', message: assistant });
  } catch (e) {
    if (full) {
      store.appendMessage(c.id, 'assistant', full, {
        ...(reasoning ? { reasoning } : {}),
        ...uiMeta(),
        ...toolMeta(),
      });
    }
    send({ type: 'error', error: e?.message || String(e) });
  } finally {
    clearInterval(heartbeat);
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
