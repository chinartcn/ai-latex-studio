/**
 * 联网搜索与网页抓取。
 *
 * 内置来源：searchfree、uapis（免 Key）、bocha（需 Key）、duckduckgo（API 实例）。
 * 可通过 SEARCH_SOURCES 选择启用哪些内置来源，SEARCH_MODE=random 随机排序，
 * SEARCH_CUSTOM_SOURCES 追加多个自定义来源。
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

/** 把一条自定义来源配置转换成 provider 实现 */
function customImpl(src) {
  const type = String(src?.type || 'bocha');
  if (type === 'bocha') {
    return (params, opts) => bochaProvider(params, { ...opts, apiKey: src.apiKey, endpoint: src.url });
  }
  if (type === 'duckduckgo') {
    return (params, opts) => duckduckgoProvider(params, { ...opts, endpoint: src.url });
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
