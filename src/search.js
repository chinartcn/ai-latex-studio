/**
 * 联网搜索与网页抓取。
 *
 * 内置来源：searchfree、uapis（免 Key）、bocha（需 Key）、duckduckgo（API 实例）。
 * 可通过 SEARCH_SOURCES 选择启用哪些内置来源，SEARCH_MODE=random 随机排序，
 * SEARCH_CUSTOM_SOURCES 追加多个自定义来源（bocha / duckduckgo / mcp）。
 *
 * MCP 来源指远程 MCP Server 的 Streamable HTTP 端点：先 initialize，再 tools/call
 * 调用搜索类工具（工具名可手动指定，留空自动挑选），结果按 URL 归一化。
 *
 * 想接入别的搜索服务时，在本文件末尾调用 registerProvider('myapi', async (params, { signal }) => ({
 *   results: [{ title, url, snippet, content, publishedAt }],
 *   answer: '可选摘要',
 * }))，然后在 SEARCH_SOURCES 中加入 myapi，无需改工具层。
 */
import dns from 'node:dns/promises';
import net from 'node:net';
import { env, getSettings, parseCustomSources } from './config.js';

const SEARCH_TIMEOUT_MS = Math.max(3000, Math.min(60000, Number(env('SEARCH_TIMEOUT_MS')) || 20000));
const FETCH_TIMEOUT_MS = Math.max(3000, Math.min(60000, Number(env('FETCH_TIMEOUT_MS')) || 25000));
const CACHE_TTL_MS = 5 * 60 * 1000;
const CACHE_MAX = 100;
const MAX_TEXT = 7000;
const MAX_SNIPPET = 420;
const MAX_HTML_BYTES = 3 * 1024 * 1024;

const providers = new Map();
const cache = new Map();

export function registerProvider(name, impl) {
  if (typeof name !== 'string' || !name.trim()) throw new Error('provider 名称不能为空');
  if (typeof impl !== 'function') throw new Error('provider 实现必须是函数');
  providers.set(name.trim(), impl);
}

export function listProviders() {
  return [...providers.keys()];
}

function providerOrder() {
  const s = getSettings();
  // SEARCH_SOURCES 为空表示显式不使用内置来源（仍可使用自定义来源）
  return String(s.SEARCH_SOURCES ?? '').split(/[,\s]+/).map((x) => x.trim()).filter(Boolean);
}

const trim = (s, n = MAX_SNIPPET) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n)}…` : t;
};

const clamp = (n, min, max, fallback) => {
  const v = Number(n);
  if (!Number.isFinite(v)) return fallback;
  return Math.max(min, Math.min(max, Math.round(v)));
};

function normalizeResults(list, provider) {
  if (!Array.isArray(list)) return [];
  return list
    .map((r) => ({
      title: trim(r?.title || r?.name || r?.url || '无标题', 160),
      url: String(r?.url || r?.link || r?.href || '').trim(),
      snippet: trim(r?.snippet || r?.content || r?.abstract || r?.description || r?.summary || ''),
      publishedAt: r?.publish_time || r?.published_at || r?.publishedAt || r?.date || '',
      provider,
    }))
    .filter((r) => /^https?:\/\//i.test(r.url));
}

/* ------------------------------ 内置 provider ------------------------------ */

async function searchfreeProvider(params, { signal }) {
  const query = params.filetype ? `${params.query} filetype:${params.filetype}` : params.query;
  const body = {
    query,
    search_depth: 'basic',
    max_results: params.maxResults,
    include_answer: Boolean(params.includeAnswer),
    include_raw_content: false,
  };
  if (params.site) body.include_domains = [params.site];
  if (params.timeRange) body.time_range = params.timeRange;
  if (params.topic) body.topic = params.topic;
  const res = await fetch('https://searchfree.site/api/search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  return {
    results: normalizeResults(data?.results, 'searchfree').slice(0, params.maxResults),
    answer: params.includeAnswer ? String(data?.answer || '').trim() : '',
  };
}

async function uapisProvider(params, { signal }) {
  const body = { query: params.query, fetch_full: false };
  if (params.site) body.site = params.site;
  if (params.filetype) body.filetype = params.filetype;
  if (params.timeRange) body.time_range = params.timeRange;
  const headers = { 'Content-Type': 'application/json' };
  const key = env('UAPIS_KEY');
  if (key) headers.Authorization = `Bearer ${key}`;
  const res = await fetch('https://uapis.cn/api/v1/search/aggregate', {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  const list = Array.isArray(data) ? data[0]?.results : data?.results;
  return {
    results: normalizeResults(list, 'uapis').slice(0, params.maxResults),
    answer: '',
  };
}

/* 博查 Web Search：https://docs.bocha.cn/api/web-search */
async function bochaProvider(params, { signal, apiKey, endpoint } = {}) {
  const s = getSettings();
  const key = apiKey || s.BOCHA_API_KEY || env('BOCHA_API_KEY');
  if (!key) throw new Error('未配置 BOCHA_API_KEY');
  const url = endpoint || 'https://api.bocha.cn/v1/web-search';
  const freshness = { day: 'oneDay', week: 'oneWeek', month: 'oneMonth', year: 'oneYear' }[params.timeRange] || 'noLimit';
  const body = {
    query: params.query,
    count: params.maxResults,
    freshness,
    summary: true,
  };
  if (params.site) body.include = params.site;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  const value = data?.data?.webPages?.value || data?.webPages?.value || [];
  return {
    results: normalizeResults(value.map((v) => ({
      title: v?.name,
      url: v?.url,
      snippet: v?.summary || v?.snippet,
      publishedAt: v?.datePublished,
    })), 'bocha').slice(0, params.maxResults),
    answer: '',
  };
}

/* DuckDuckGo API（自建 / 公共实例）：https://github.com/binjie09/duckduckgo-api */
async function duckduckgoProvider(params, { signal, endpoint } = {}) {
  const s = getSettings();
  const base = String(endpoint || s.DUCKDUCKGO_API_URL || 'https://duckduckgo-api.vercel.app')
    .replace(/\/+$/, '');
  const qs = new URLSearchParams({
    q: params.query,
    max_results: String(params.maxResults),
  });
  if (params.site) qs.set('site', params.site);
  const res = await fetch(`${base}/search?${qs.toString()}`, {
    signal,
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  const list = Array.isArray(data) ? data : (data?.results || []);
  return {
    results: normalizeResults(list.map((r) => ({
      title: r?.title,
      url: r?.href || r?.url,
      snippet: r?.body || r?.snippet,
    })), 'duckduckgo').slice(0, params.maxResults),
    answer: '',
  };
}

registerProvider('searchfree', searchfreeProvider);
registerProvider('uapis', uapisProvider);
registerProvider('bocha', bochaProvider);
registerProvider('duckduckgo', duckduckgoProvider);

/* ------------------------------ MCP 来源 ------------------------------ */

const MCP_PROTOCOL_VERSION = '2025-03-26';
const MCP_MAX_BODY = 4 * 1024 * 1024;

function mcpAuthHeader(apiKey) {
  const key = String(apiKey || '').trim();
  if (!key) return '';
  return /^Bearer\s+/i.test(key) ? key : `Bearer ${key}`;
}

/** MCP 可能返回 text/event-stream；取第一个带 result / error 的事件 */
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

async function mcpReadResponse(res) {
  const type = String(res.headers.get('content-type') || '').toLowerCase();
  const sessionId = res.headers.get('mcp-session-id') || '';
  if (!res.ok) {
    let body = '';
    try { body = (await res.text()).slice(0, 400); } catch { /* ignore */ }
    throw new Error(`HTTP ${res.status}${body ? `：${body}` : ''}`);
  }
  const text = await res.text();
  if (!text.trim()) return { json: null, sessionId };
  if (text.length > MCP_MAX_BODY) throw new Error('MCP 响应过大');
  if (type.includes('text/event-stream') || /^\s*(event|data):/m.test(text)) {
    return { json: parseSsePayload(text), sessionId };
  }
  try {
    return { json: JSON.parse(text), sessionId };
  } catch {
    throw new Error('MCP 返回了非 JSON 响应');
  }
}

async function mcpRpc(endpoint, payload, { signal, apiKey, sessionId, protocolVersion } = {}) {
  const headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
  };
  const auth = mcpAuthHeader(apiKey);
  if (auth) headers.Authorization = auth;
  if (sessionId) {
    headers['Mcp-Session-Id'] = sessionId;
    headers['MCP-Protocol-Version'] = protocolVersion || MCP_PROTOCOL_VERSION;
  }
  const res = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
    signal,
  });
  const { json, sessionId: nextSession } = await mcpReadResponse(res);
  if (json?.error) throw new Error(json.error?.message || JSON.stringify(json.error));
  return { json, sessionId: nextSession || sessionId || '' };
}

/** 从 MCP tools/list 中挑选最像搜索的工具 */
function pickSearchTool(tools) {
  const list = Array.isArray(tools) ? tools : [];
  const scored = list.map((t) => {
    const name = String(t?.name || '');
    const hay = `${name} ${t?.description || ''}`.toLowerCase();
    let score = 0;
    if (/^search$/i.test(name)) score += 5;
    if (/search/.test(hay)) score += 3;
    if (/web|internet|online/.test(hay)) score += 1;
    if (/query|find|lookup/.test(hay)) score += 1;
    return { name, score };
  }).filter((t) => t.name);
  scored.sort((a, b) => b.score - a.score);
  return scored[0]?.name || '';
}

/** 参数模板：支持 {{query}} / {{max_results}} / {{site}} 等占位符 */
function fillMcpTemplate(value, vars) {
  if (Array.isArray(value)) return value.map((v) => fillMcpTemplate(v, vars));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = fillMcpTemplate(v, vars);
    return out;
  }
  if (typeof value !== 'string') return value;
  const whole = /^\{\{\s*([\w.-]+)\s*\}\}$/.exec(value);
  if (whole) return Object.prototype.hasOwnProperty.call(vars, whole[1]) ? vars[whole[1]] : '';
  return value.replace(/\{\{\s*([\w.-]+)\s*\}\}/g, (_, k) => (vars[k] == null ? '' : String(vars[k])));
}

function mcpArguments(rawTemplate, params) {
  const vars = {
    query: params.query,
    max_results: params.maxResults,
    site: params.site || '',
    filetype: params.filetype || '',
    time_range: params.timeRange || '',
    topic: params.topic || '',
  };
  let tpl = null;
  const raw = String(rawTemplate || '').trim();
  if (raw) {
    try { tpl = JSON.parse(raw); } catch { throw new Error('MCP 参数模板不是合法 JSON'); }
  }
  if (!tpl || typeof tpl !== 'object' || Array.isArray(tpl)) {
    tpl = { query: '{{query}}', max_results: '{{max_results}}' };
  }
  const args = fillMcpTemplate(tpl, vars);
  for (const key of Object.keys(args)) {
    if (args[key] === '') delete args[key];
  }
  return args;
}

/** 在结构化返回值里递归寻找结果数组 */
function collectMcpResults(value, depth = 0, out = []) {
  if (depth > 4 || value == null) return out;
  if (Array.isArray(value)) {
    if (value.some((v) => v && typeof v === 'object' && (v.url || v.link || v.href))) {
      out.push(...value);
      return out;
    }
    for (const v of value) collectMcpResults(v, depth + 1, out);
    return out;
  }
  if (typeof value === 'object') {
    for (const key of ['results', 'items', 'data', 'organic', 'documents', 'hits', 'webPages', 'value', 'pages', 'entries', 'content']) {
      if (value[key] != null) collectMcpResults(value[key], depth + 1, out);
    }
  }
  return out;
}

/** 纯文本结果：优先 Markdown 链接，退化为裸 URL */
function parseMcpTextResults(text) {
  const out = [];
  const s = String(text || '');
  const md = /\[([^\]\n]{1,200})\]\((https?:\/\/[^\s)]+)\)/g;
  let m;
  while ((m = md.exec(s))) out.push({ title: m[1], url: m[2] });
  if (out.length) return out;
  const urls = /(https?:\/\/[^\s<>"')\]]+)/g;
  while ((m = urls.exec(s))) out.push({ title: m[1], url: m[1] });
  return out;
}

function mcpResultText(result) {
  return (result?.content || [])
    .filter((c) => c && c.type === 'text' && c.text)
    .map((c) => String(c.text))
    .join('\n')
    .trim();
}

function extractMcpResults(result) {
  if (result?.isError) throw new Error(mcpResultText(result).slice(0, 300) || 'MCP 工具返回错误');
  const raw = [];
  if (result?.structuredContent) raw.push(...collectMcpResults(result.structuredContent));
  for (const item of result?.content || []) {
    if (!item || item.type !== 'text' || !item.text) continue;
    const text = String(item.text);
    let parsed = null;
    try { parsed = JSON.parse(text); } catch { /* 纯文本 */ }
    if (parsed !== null) {
      raw.push(...collectMcpResults(parsed));
    } else {
      raw.push(...parseMcpTextResults(text));
    }
  }
  return raw;
}

async function mcpProvider(params, { signal, endpoint, apiKey, tool, args } = {}) {
  const url = String(endpoint || '').trim();
  if (!url) throw new Error('MCP 来源缺少 URL');
  if (!/^https?:\/\//i.test(url)) throw new Error('MCP URL 必须以 http/https 开头');

  let sessionId = '';
  let protocolVersion = MCP_PROTOCOL_VERSION;
  let seq = 0;
  const call = async (method, p) => {
    const payload = { jsonrpc: '2.0', id: ++seq, method };
    if (p !== undefined) payload.params = p;
    const res = await mcpRpc(url, payload, { signal, apiKey, sessionId, protocolVersion });
    if (res.sessionId) sessionId = res.sessionId;
    return res.json?.result;
  };
  const notify = async (method, p) => {
    const payload = { jsonrpc: '2.0', method };
    if (p !== undefined) payload.params = p;
    await mcpRpc(url, payload, { signal, apiKey, sessionId, protocolVersion });
  };

  const init = await call('initialize', {
    protocolVersion: MCP_PROTOCOL_VERSION,
    capabilities: {},
    clientInfo: { name: 'ai-latex-studio', version: '1.1' },
  });
  if (init?.protocolVersion) protocolVersion = String(init.protocolVersion);
  try {
    await notify('notifications/initialized');
  } catch { /* 部分服务不支持通知，忽略 */ }

  let toolName = String(tool || '').trim();
  if (!toolName) {
    const listed = await call('tools/list', {});
    toolName = pickSearchTool(listed?.tools);
  }
  if (!toolName) throw new Error('MCP 服务没有可用工具，请手动填写工具名');

  const result = await call('tools/call', { name: toolName, arguments: mcpArguments(args, params) });
  const seen = new Set();
  const results = normalizeResults(extractMcpResults(result), 'mcp')
    .filter((r) => {
      if (seen.has(r.url)) return false;
      seen.add(r.url);
      return true;
    })
    .slice(0, params.maxResults);
  if (!results.length) {
    const text = mcpResultText(result);
    return { results: [], answer: params.includeAnswer ? text.slice(0, 1500) : '' };
  }
  return { results, answer: '' };
}

/** 把一条自定义来源配置转换成 provider 实现 */
function customImpl(src) {
  const type = String(src?.type || 'bocha');
  if (type === 'bocha') {
    return (params, opts) => bochaProvider(params, { ...opts, apiKey: src.apiKey, endpoint: src.url });
  }
  if (type === 'duckduckgo') {
    return (params, opts) => duckduckgoProvider(params, { ...opts, endpoint: src.url });
  }
  if (type === 'mcp') {
    return (params, opts) => mcpProvider(params, {
      ...opts,
      endpoint: src.url,
      apiKey: src.apiKey,
      tool: src.tool,
      args: src.args,
    });
  }
  return null;
}

/** 按设置解析出本次要尝试的 provider 列表；random 模式打乱顺序 */
export function resolveSearchProviders() {
  const s = getSettings();
  const list = [];
  for (const name of providerOrder()) {
    const impl = providers.get(name);
    if (impl) list.push({ name, impl });
  }
  for (const src of parseCustomSources(s.SEARCH_CUSTOM_SOURCES)) {
    if (!src || src.enabled === false || !src.id) continue;
    const impl = customImpl(src);
    if (impl) list.push({ name: `custom:${src.name || src.id}`, impl });
  }
  if (s.SEARCH_MODE === 'random') {
    for (let i = list.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [list[i], list[j]] = [list[j], list[i]];
    }
  }
  return list;
}

/* -------------------------------- 搜索入口 -------------------------------- */

export async function webSearch(args = {}) {
  const query = String(args.query || '').trim();
  if (!query) throw new Error('query 不能为空');
  if (query.length > 400) throw new Error('query 过长（最多 400 字）');

  const params = {
    query,
    maxResults: clamp(args.max_results ?? args.maxResults, 1, 10, 5),
    site: String(args.site || '').trim().slice(0, 200),
    filetype: String(args.filetype || '').trim().slice(0, 20),
    timeRange: String(args.time_range || args.timeRange || '').trim(),
    topic: String(args.topic || '').trim(),
    includeAnswer: Boolean(args.include_answer ?? args.includeAnswer),
  };

  const s = getSettings();
  const sourceSig = JSON.stringify([s.SEARCH_SOURCES, s.SEARCH_MODE, s.SEARCH_CUSTOM_SOURCES]);
  const key = JSON.stringify({ ...params, src: sourceSig });
  const hit = cache.get(key);
  if (hit && hit.expires > Date.now()) return hit.text;

  const order = resolveSearchProviders();
  if (!order.length) throw new Error(`没有可用的搜索来源（已注册：${listProviders().join(', ') || '无'}）`);

  const errors = [];
  for (const { name, impl } of order) {
    try {
      const out = await impl(params, { signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS) });
      const results = out?.results || [];
      if (!results.length) {
        errors.push(`${name}: 无结果`);
        continue;
      }
      const text = formatSearch({ ...params, results, answer: out?.answer, provider: name });
      cache.set(key, { expires: Date.now() + CACHE_TTL_MS, text });
      if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
      return text;
    } catch (e) {
      const msg = e?.name === 'TimeoutError' ? `超时（${SEARCH_TIMEOUT_MS / 1000}s）` : (e?.message || String(e));
      errors.push(`${name}: ${msg}`);
    }
  }
  throw new Error(`所有搜索来源均失败：${errors.join('；')}`);
}

function formatSearch({ query, results, answer, includeAnswer, provider }) {
  const lines = [];
  if (includeAnswer && answer) {
    lines.push(`第三方 AI 摘要（来自 ${provider}，仅供参考，请用下方链接核对）：`);
    lines.push(answer.slice(0, 1500));
    lines.push('');
  }
  lines.push(`搜索「${query}」：${results.length} 条结果`);
  results.forEach((r, i) => {
    lines.push(`${i + 1}. ${r.title}`);
    lines.push(`   ${r.url}`);
    if (r.publishedAt) lines.push(`   时间：${String(r.publishedAt).slice(0, 40)}`);
    if (r.snippet) lines.push(`   摘要：${r.snippet}`);
  });
  let text = lines.join('\n');
  if (text.length > MAX_TEXT) text = `${text.slice(0, MAX_TEXT)}\n…（结果过长已截断）`;
  return text;
}

/* -------------------------------- 网页抓取 -------------------------------- */

function isPrivateIPv4(ip) {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b] = parts;
  return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
    || (a === 100 && b >= 64 && b <= 127) || a >= 224;
}

function isPrivateIp(ip) {
  const raw = String(ip || '').trim().toLowerCase();
  if (!raw) return true;
  if (net.isIPv4(raw)) return isPrivateIPv4(raw);
  if (net.isIPv6(raw)) {
    if (raw === '::1' || raw === '::') return true;
    if (raw.startsWith('fc') || raw.startsWith('fd') || raw.startsWith('fe80')) return true;
    const mapped = raw.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateIPv4(mapped[1]);
    return false;
  }
  return true;
}

async function assertPublicUrl(raw) {
  let u;
  try {
    u = new URL(raw);
  } catch {
    throw new Error('URL 格式不正确');
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('只支持 http/https 链接');
  const host = u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!host) throw new Error('URL 缺少主机名');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new Error('不允许抓取内网地址');
  }
  if (net.isIP(host)) {
    if (isPrivateIp(host)) throw new Error('不允许抓取内网地址');
    return u;
  }
  let addrs;
  try {
    addrs = await dns.lookup(host, { all: true });
  } catch {
    throw new Error(`域名解析失败：${host}`);
  }
  if (!addrs.length || addrs.some((a) => isPrivateIp(a.address))) throw new Error('不允许抓取内网地址');
  return u;
}

function decodeEntities(s) {
  return String(s)
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => {
      const code = parseInt(h, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_, d) => {
      const code = Number(d);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    });
}

export function htmlToText(html) {
  const title = decodeEntities((String(html).match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '').trim();
  let body = String(html).replace(/<!--[\s\S]*?-->/g, '');
  body = body.replace(/<(script|style|noscript|template|svg|canvas|iframe)[\s\S]*?<\/\1>/gi, ' ');
  body = body.replace(/<(nav|header|footer|aside)\b[\s\S]*?<\/\1>/gi, ' ');
  const b = body.match(/<body[^>]*>([\s\S]*)<\/body>/i);
  if (b) body = b[1];
  body = body
    .replace(/<(br|\/p|\/div|\/li|\/tr|\/h[1-6]|\/section|\/article|\/header|\/footer|\/blockquote)\s*\/?>/gi, '\n')
    .replace(/<li[^>]*>/gi, '\n- ')
    .replace(/<[^>]+>/g, ' ');
  body = decodeEntities(body)
    .replace(/[ \t\f\v\u00a0]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return { title, text: body };
}

async function readLimited(res) {
  const type = String(res.headers.get('content-type') || '').toLowerCase();
  const declared = Number(res.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > MAX_HTML_BYTES) throw new Error('网页内容过大（超过 3MB）');
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_HTML_BYTES) {
      try { await reader.cancel(); } catch { /* ignore */ }
      throw new Error('网页内容过大（超过 3MB）');
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export async function webFetch(args = {}) {
  const rawUrl = String(args.url || '').trim();
  if (!rawUrl) throw new Error('url 不能为空');
  const maxChars = clamp(args.max_chars ?? args.maxChars, 500, 20000, 6000);

  await assertPublicUrl(rawUrl);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  let res;
  try {
    res = await fetch(rawUrl, {
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; AI-LaTeX-Studio/1.1)',
        Accept: 'text/html,application/xhtml+xml,text/plain,application/json;q=0.8,*/*;q=0.5',
        'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
      },
    });
  } catch (e) {
    clearTimeout(timer);
    if (e?.name === 'AbortError') throw new Error(`抓取超时（${FETCH_TIMEOUT_MS / 1000}s）`);
    throw new Error(`抓取失败：${e?.message || e}`);
  }

  try {
    if (!res.ok) throw new Error(`抓取失败：HTTP ${res.status}`);
    if (res.url && res.url !== rawUrl) await assertPublicUrl(res.url);

    const type = String(res.headers.get('content-type') || '').toLowerCase();
    const raw = await readLimited(res);
    if (/application\/pdf|application\/octet-stream|image\/|audio\/|video\//.test(type)) {
      throw new Error(`不支持的内容类型：${type.split(';')[0]}（目前只支持 HTML/文本/JSON）`);
    }

    let title = '';
    let text = raw;
    if (/json/.test(type)) {
      try { text = JSON.stringify(JSON.parse(raw), null, 2); } catch { /* 保留原文 */ }
    } else if (/html|xml/.test(type) || /^\s*</.test(raw.slice(0, 200))) {
      const parsed = htmlToText(raw);
      title = parsed.title;
      text = parsed.text;
    }
    text = text.trim();
    if (!text) throw new Error('网页没有可提取的正文');

    const head = [title ? `标题：${title}` : '', `URL：${res.url || rawUrl}`].filter(Boolean).join('\n');
    const cut = text.length > maxChars ? `${text.slice(0, maxChars)}\n…（正文已截断，共 ${text.length} 字符）` : text;
    return `${head}\n\n${cut}`;
  } catch (e) {
    if (e?.name === 'AbortError') throw new Error(`抓取超时（${FETCH_TIMEOUT_MS / 1000}s）`);
    throw e;
  } finally {
    clearTimeout(timer);
  }
}
