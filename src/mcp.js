import { getSettings, parseMcpServers } from './config.js';

/* MCP（Model Context Protocol）工具服务器客户端。
   通过 Streamable HTTP 连接远端 MCP Server，把它的工具暴露给模型：
   - 工具名统一为 mcp_<服务器>_<工具>，避免与内置工具冲突；
   - 聊天开始时拉取工具列表，单次对话内固定；
   - 调用时新建会话执行 initialize → tools/call。 */

export const MCP_PROTOCOL_VERSION = '2025-03-26';
const MAX_BODY = 4 * 1024 * 1024;
const MAX_RESULT = 20000;
const CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_TOOLS_PER_SERVER = 40;
const MAX_TOOLS_TOTAL = 60;

/** 从设置中读取启用的 MCP 服务器 */
export function getServers() {
  return parseMcpServers(getSettings().MCP_SERVERS)
    .filter((s) => s && s.id && s.url && s.enabled !== false)
    .map((s) => ({
      id: String(s.id),
      name: String(s.name || s.id),
      url: String(s.url).trim(),
      token: String(s.token || ''),
    }));
}

function authHeader(token) {
  const key = String(token || '').trim();
  if (!key) return '';
  return /^Bearer\s+/i.test(key) ? key : `Bearer ${key}`;
}

function parseSsePayload(text) {
  let last = null;
  for (const block of String(text || '').split(/\r?\n\r?\n/)) {
    const data = block.split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trimStart())
      .join('\n');
    if (!data) continue;
    try {
      const json = JSON.parse(data);
      last = json;
      if (json?.result !== undefined || json?.error) return json;
    } catch { /* 忽略非 JSON 事件 */ }
  }
  return last;
}

async function readResponse(res) {
  const type = String(res.headers.get('content-type') || '').toLowerCase();
  const sessionId = res.headers.get('mcp-session-id') || '';
  if (!res.ok) {
    let body = '';
    try { body = (await res.text()).slice(0, 400); } catch { /* ignore */ }
    throw new Error(`HTTP ${res.status}${body ? `：${body}` : ''}`);
  }
  const text = await res.text();
  if (!text.trim()) return { json: null, sessionId };
  if (text.length > MAX_BODY) throw new Error('MCP 响应过大');
  if (type.includes('text/event-stream') || /^\s*(event|data):/m.test(text)) {
    return { json: parseSsePayload(text), sessionId };
  }
  try {
    return { json: JSON.parse(text), sessionId };
  } catch {
    throw new Error('MCP 返回了非 JSON 响应');
  }
}

/** 建立一次 MCP 会话（initialize + notifications/initialized） */
export async function openSession(server, { signal } = {}) {
  const url = String(server?.url || '').trim();
  if (!url) throw new Error('MCP 服务器缺少 URL');
  if (!/^https?:\/\//i.test(url)) throw new Error('MCP URL 必须以 http/https 开头');
  const token = String(server?.token || '');
  let sessionId = '';
  let protocolVersion = MCP_PROTOCOL_VERSION;
  let seq = 0;

  const rpc = async (payload) => {
    const headers = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    };
    const auth = authHeader(token);
    if (auth) headers.Authorization = auth;
    if (sessionId) {
      headers['Mcp-Session-Id'] = sessionId;
      headers['MCP-Protocol-Version'] = protocolVersion;
    }
    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal,
    });
    const { json, sessionId: nextSession } = await readResponse(res);
    if (nextSession) sessionId = nextSession;
    if (json?.error) throw new Error(json.error?.message || JSON.stringify(json.error));
    return json?.result;
  };

  const call = (method, params) => {
    const payload = { jsonrpc: '2.0', id: ++seq, method };
    if (params !== undefined) payload.params = params;
    return rpc(payload);
  };
  const notify = (method, params) => {
    const payload = { jsonrpc: '2.0', method };
    if (params !== undefined) payload.params = params;
    return rpc(payload);
  };

  const init = await call('initialize', {
    protocolVersion: MCP_PROTOCOL_VERSION,
    capabilities: {},
    clientInfo: { name: 'ai-latex-studio', version: '1.1' },
  });
  if (init?.protocolVersion) protocolVersion = String(init.protocolVersion);
  try {
    await notify('notifications/initialized');
  } catch { /* 部分服务不支持通知 */ }

  return { url, call, notify, serverInfo: init?.serverInfo || {} };
}

/** 拉取某个 MCP 服务器的工具列表 */
export async function listTools(server, { signal, timeoutMs = 8000 } = {}) {
  const sess = await openSession(server, { signal: signal || AbortSignal.timeout(timeoutMs) });
  const out = await sess.call('tools/list', {});
  return Array.isArray(out?.tools) ? out.tools : [];
}

function normalizeSchema(schema) {
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) {
    return { type: 'object', properties: {} };
  }
  const out = { ...schema };
  if (out.type !== 'object') out.type = 'object';
  if (!out.properties || typeof out.properties !== 'object' || Array.isArray(out.properties)) {
    out.properties = {};
  }
  return out;
}

function sanitizeName(value) {
  return String(value || '')
    .replace(/[^A-Za-z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '') || 'tool';
}

function uniqueToolName(server, toolName, used) {
  const prefix = `mcp_${sanitizeName(server.name || server.id).toLowerCase().slice(0, 20) || 'server'}`;
  let base = `${prefix}_${sanitizeName(toolName)}`;
  if (base.length > 64) base = base.slice(0, 64);
  let name = base;
  let i = 2;
  while (used.has(name)) {
    const suffix = `_${i}`;
    i += 1;
    name = base.slice(0, 64 - suffix.length) + suffix;
  }
  used.add(name);
  return name;
}

let cache = { key: '', at: 0, defs: [], routes: new Map() };

/** 生成当前设置下可用的 MCP 工具定义（OpenAI function 格式） */
export async function toolDefsForChat() {
  const servers = getServers();
  const key = JSON.stringify(servers.map((s) => [s.id, s.url, s.token]));
  if (cache.key === key && Date.now() - cache.at < CACHE_TTL_MS) return cache.defs;

  const fetched = await Promise.all(servers.map(async (server) => {
    try {
      return { server, tools: await listTools(server, { timeoutMs: 6000 }) };
    } catch {
      return { server, tools: [] };
    }
  }));

  const defs = [];
  const routes = new Map();
  const used = new Set();
  for (const { server, tools } of fetched) {
    for (const tool of tools.slice(0, MAX_TOOLS_PER_SERVER)) {
      if (defs.length >= MAX_TOOLS_TOTAL) break;
      const original = String(tool?.name || '').trim();
      if (!original) continue;
      const name = uniqueToolName(server, original, used);
      defs.push({
        type: 'function',
        function: {
          name,
          description: `[MCP ${server.name}] ${String(tool?.description || original)}`.slice(0, 1024),
          parameters: normalizeSchema(tool?.inputSchema),
        },
      });
      routes.set(name, { server, tool: original });
    }
  }
  cache = { key, at: Date.now(), defs, routes };
  return defs;
}

export function isMcpTool(name) {
  return cache.routes.has(String(name || ''));
}

/** 格式化 MCP 工具返回值 */
export function mcpResultText(result) {
  return (result?.content || [])
    .filter((c) => c && c.type === 'text' && c.text)
    .map((c) => String(c.text))
    .join('\n')
    .trim();
}

function formatResult(result) {
  if (!result) return '（MCP 工具没有返回内容）';
  if (result.isError) return `MCP 工具执行失败：${mcpResultText(result).slice(0, 500) || '未知错误'}`;
  const text = mcpResultText(result);
  if (text) return text.slice(0, MAX_RESULT);
  if (result.structuredContent !== undefined) {
    try { return JSON.stringify(result.structuredContent).slice(0, MAX_RESULT); } catch { /* ignore */ }
  }
  try { return JSON.stringify(result).slice(0, MAX_RESULT); } catch { return String(result); }
}

/** 调用一个 MCP 工具（name 为暴露给模型的工具名） */
export async function runTool(name, args) {
  let route = cache.routes.get(String(name || ''));
  if (!route) {
    await toolDefsForChat();
    route = cache.routes.get(String(name || ''));
  }
  if (!route) throw new Error(`未找到 MCP 工具：${name}（服务器可能已停用或不可达）`);
  const sess = await openSession(route.server, { signal: AbortSignal.timeout(30000) });
  const result = await sess.call('tools/call', {
    name: route.tool,
    arguments: args && typeof args === 'object' ? args : {},
  });
  return formatResult(result);
}

/** 测试一个 MCP 服务器，返回工具列表 */
export async function testServer(server) {
  const tools = await listTools({
    id: server?.id || 'test',
    name: server?.name || 'test',
    url: server?.url,
    token: server?.token,
  }, { timeoutMs: 10000 });
  return tools.map((t) => ({
    name: String(t?.name || ''),
    description: String(t?.description || '').slice(0, 300),
  })).filter((t) => t.name);
}
