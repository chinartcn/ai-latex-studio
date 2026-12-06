import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(HERE, '..');
/** 临时上传文件保留时长（1 小时） */
export const UPLOAD_TTL_MS = 60 * 60 * 1000;
export const PATHS = {
  root: ROOT,
  env: path.join(ROOT, '.env'),
  envExample: path.join(ROOT, '.env.example'),
  skill: path.join(ROOT, 'skill.md'),
  settings: path.join(ROOT, 'data', 'settings.json'),
  db: path.join(ROOT, 'data', 'db.json'),
  data: path.join(ROOT, 'data'),
  conversations: path.join(ROOT, 'data', 'conversations'),
  uploads: path.join(ROOT, 'workspace', 'upload'),
  memories: path.join(ROOT, 'data', 'memories.json'),
  logs: path.join(ROOT, 'data', 'logs.jsonl'),
  widgets: path.join(ROOT, 'data', 'widgets'),
  extensions: path.join(ROOT, 'data', 'extensions'),
  jobs: path.join(ROOT, 'data', 'jobs'),
  workspace: path.join(ROOT, 'workspace'),
  cache: path.join(ROOT, 'cache'),
  tex: path.join(ROOT, 'tex'),
  preamble: path.join(ROOT, 'tex', 'preamble.tex'),
  dist: path.join(ROOT, 'dist'),
};

function parseEnvFile(file) {
  const out = {};
  if (!fs.existsSync(file)) return out;
  for (const raw of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq < 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    out[key] = val;
  }
  return out;
}

const fileEnv = parseEnvFile(PATHS.env);
const baseEnv = { ...fileEnv, ...process.env };

const DEFAULTS = {
  PORT: '3000',
  HOST: '0.0.0.0',
  OPENAI_BASE_URL: 'https://api.openai.com/v1',
  OPENAI_API_KEY: '',
  OPENAI_MODEL: 'gpt-4o-mini',
  OPENAI_TEMPERATURE: '0.3',
  TEX_DISABLE_SHELL_ESCAPE: 'true',
  TEX_TIMEOUT_MS: '120000',
  TEX_CONCURRENCY: '2',
  TEX_MAX_SOURCE: '20000',
  RENDER_THROTTLE_MS: '350',
  INJECT_SKILL: 'true',
  ENABLE_TOOLS: 'true',
  AI_IDLE_TIMEOUT_MS: '180000',
  MAX_TOOL_ROUNDS: '120',
  SUBAGENT_MAX_ROUNDS: '80',
  INPUT_COLLAPSE_LINES: '6',
  TOOL_HISTORY_COMPACT: 'true',
  SHELL_ENABLED: 'false',
  SHELL_PERMISSION: 'readonly',
  SHELL_CONFIRM_READONLY: 'none',
  SHELL_CONFIRM_WORKSPACE: 'dangerous',
  SHELL_CONFIRM_FULL: 'all',
  SEARCH_SOURCES: 'searchfree,uapis',
  SEARCH_MODE: 'order',
  BOCHA_API_KEY: '',
  DUCKDUCKGO_API_URL: 'https://duckduckgo-api.vercel.app',
  SEARCH_CUSTOM_SOURCES: '[]',
  MCP_SERVERS: '[]',
};

export function env(key, fallback) {
  const v = baseEnv[key];
  return v === undefined || v === '' ? (fallback ?? DEFAULTS[key] ?? '') : v;
}

// 运行时可改的设置存 data/settings.json，优先级高于 .env / 进程环境变量
function loadOverrides() {
  try {
    return JSON.parse(fs.readFileSync(PATHS.settings, 'utf8'));
  } catch {
    return {};
  }
}

let overrides = loadOverrides();

const SETTING_KEYS = [
  'OPENAI_BASE_URL', 'OPENAI_API_KEY', 'OPENAI_MODEL', 'OPENAI_TEMPERATURE',
  'INJECT_SKILL', 'EXTRA_SYSTEM_PROMPT', 'STREAM', 'INPUT_COLLAPSE_LINES',
  'TOOL_HISTORY_COMPACT',
  'SHELL_ENABLED', 'SHELL_PERMISSION',
  'SHELL_CONFIRM_READONLY', 'SHELL_CONFIRM_WORKSPACE', 'SHELL_CONFIRM_FULL',
  'SEARCH_SOURCES', 'SEARCH_MODE', 'BOCHA_API_KEY', 'DUCKDUCKGO_API_URL', 'SEARCH_CUSTOM_SOURCES',
  'MCP_SERVERS',
];

export function getSettings() {
  const s = {};
  for (const k of SETTING_KEYS) {
    s[k] = Object.prototype.hasOwnProperty.call(overrides, k) ? overrides[k] : env(k);
  }
  s.PORT = Number(env('PORT'));
  s.HOST = env('HOST');
  s.TEX_DISABLE_SHELL_ESCAPE = env('TEX_DISABLE_SHELL_ESCAPE') !== 'false';
  s.TEX_TIMEOUT_MS = Number(env('TEX_TIMEOUT_MS')) || 120000;
  s.TEX_CONCURRENCY = Math.max(1, Math.min(8, Number(env('TEX_CONCURRENCY')) || 2));
  s.TEX_MAX_SOURCE = Number(env('TEX_MAX_SOURCE')) || 20000;
  s.RENDER_THROTTLE_MS = Number(env('RENDER_THROTTLE_MS')) || 350;
  s.ENABLE_TOOLS = env('ENABLE_TOOLS') !== 'false';
  s.AI_IDLE_TIMEOUT_MS = Math.max(30000, Number(env('AI_IDLE_TIMEOUT_MS')) || 180000);
  s.MAX_TOOL_ROUNDS = Math.max(1, Math.min(500, Number(env('MAX_TOOL_ROUNDS')) || 120));
  s.SUBAGENT_MAX_ROUNDS = Math.max(1, Math.min(400, Number(env('SUBAGENT_MAX_ROUNDS')) || 80));
  s.INPUT_COLLAPSE_LINES = Math.max(0, Math.min(50, Number(env('INPUT_COLLAPSE_LINES')) || 0));
  s.TOOL_HISTORY_COMPACT = String(s.TOOL_HISTORY_COMPACT ?? 'true') !== 'false';
  s.SHELL_ENABLED = String(s.SHELL_ENABLED ?? 'false') === 'true';
  s.SHELL_PERMISSION = ['readonly', 'workspace', 'full'].includes(String(s.SHELL_PERMISSION))
    ? String(s.SHELL_PERMISSION) : 'readonly';
  const confirmMode = (v, fallback) => (['all', 'dangerous', 'none'].includes(String(v)) ? String(v) : fallback);
  s.SHELL_CONFIRM_READONLY = confirmMode(s.SHELL_CONFIRM_READONLY, 'none');
  s.SHELL_CONFIRM_WORKSPACE = confirmMode(s.SHELL_CONFIRM_WORKSPACE, 'dangerous');
  s.SHELL_CONFIRM_FULL = confirmMode(s.SHELL_CONFIRM_FULL, 'all');
  s.OPENAI_TEMPERATURE = Number(s.OPENAI_TEMPERATURE);
  return s;
}

/** 解析自定义搜索来源（损坏时返回空数组） */
export function parseCustomSources(raw) {
  try {
    const arr = typeof raw === 'string' ? JSON.parse(raw || '[]') : raw;
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

/** 解析 MCP 服务器列表（损坏时返回空数组） */
export function parseMcpServers(raw) {
  return parseCustomSources(raw);
}

export function publicSettings() {
  const s = getSettings();
  const sources = String(s.SEARCH_SOURCES ?? '')
    .split(/[,\s]+/).map((x) => x.trim()).filter(Boolean);
  return {
    baseURL: s.OPENAI_BASE_URL,
    model: s.OPENAI_MODEL,
    temperature: s.OPENAI_TEMPERATURE,
    stream: String(s.STREAM ?? 'true') !== 'false',
    injectSkill: String(s.INJECT_SKILL) !== 'false',
    extraSystemPrompt: s.EXTRA_SYSTEM_PROMPT || '',
    hasApiKey: Boolean(s.OPENAI_API_KEY && s.OPENAI_API_KEY !== 'sk-your-key-here'),
    renderThrottleMs: s.RENDER_THROTTLE_MS,
    collapseLines: s.INPUT_COLLAPSE_LINES,
    toolHistoryCompact: Boolean(s.TOOL_HISTORY_COMPACT),
    shellEnabled: Boolean(s.SHELL_ENABLED),
    shellPermission: s.SHELL_PERMISSION,
    shellConfirm: {
      readonly: s.SHELL_CONFIRM_READONLY,
      workspace: s.SHELL_CONFIRM_WORKSPACE,
      full: s.SHELL_CONFIRM_FULL,
    },
    searchSources: sources,
    searchMode: s.SEARCH_MODE === 'random' ? 'random' : 'order',
    hasBochaKey: Boolean(s.BOCHA_API_KEY && s.BOCHA_API_KEY !== 'sk-your-key-here'),
    duckduckgoApiUrl: s.DUCKDUCKGO_API_URL || DEFAULTS.DUCKDUCKGO_API_URL,
    searchCustomSources: parseCustomSources(s.SEARCH_CUSTOM_SOURCES).map((src) => ({
      id: String(src?.id || ''),
      name: String(src?.name || ''),
      type: String(src?.type || 'bocha'),
      url: String(src?.url || ''),
      tool: String(src?.tool || ''),
      args: String(src?.args || ''),
      enabled: src?.enabled !== false,
      hasApiKey: Boolean(src?.apiKey),
    })).filter((src) => src.id),
    mcpServers: parseMcpServers(s.MCP_SERVERS).map((srv) => ({
      id: String(srv?.id || ''),
      name: String(srv?.name || ''),
      url: String(srv?.url || ''),
      enabled: srv?.enabled !== false,
      hasToken: Boolean(srv?.token),
    })).filter((srv) => srv.id),
  };
}

export function updateSettings(patch) {
  for (const [k, v] of Object.entries(patch)) {
    if (!SETTING_KEYS.includes(k)) continue;
    if (k === 'SEARCH_SOURCES' && v === '') {
      // 显式清空 = 不使用任何内置来源（仍可使用自定义来源）
      overrides[k] = '';
      continue;
    }
    if (k === 'SEARCH_CUSTOM_SOURCES' && v !== undefined && v !== null && v !== '') {
      // 前端不会回传已保存的 apiKey：按 id 合并，空值沿用旧 Key
      const incoming = parseCustomSources(v);
      const existing = parseCustomSources(
        Object.prototype.hasOwnProperty.call(overrides, k) ? overrides[k] : env(k),
      );
      const prevById = new Map(existing.map((src) => [String(src?.id || ''), src]));
      overrides[k] = JSON.stringify(incoming.map((src) => {
        const prev = prevById.get(String(src?.id || '')) || {};
        return {
          id: String(src?.id || ''),
          name: String(src?.name || ''),
          type: String(src?.type || 'bocha'),
          url: String(src?.url || ''),
          tool: String(src?.tool || ''),
          args: String(src?.args || ''),
          enabled: src?.enabled !== false,
          apiKey: src?.apiKey ? String(src.apiKey) : String(prev?.apiKey || ''),
        };
      }).filter((src) => src.id));
      continue;
    }
    if (k === 'MCP_SERVERS' && v !== undefined && v !== null && v !== '') {
      // 前端不会回传已保存的 token：按 id 合并，空值沿用旧 Token
      const incoming = parseMcpServers(v);
      const existing = parseMcpServers(
        Object.prototype.hasOwnProperty.call(overrides, k) ? overrides[k] : env(k),
      );
      const prevById = new Map(existing.map((srv) => [String(srv?.id || ''), srv]));
      overrides[k] = JSON.stringify(incoming.map((srv) => {
        const prev = prevById.get(String(srv?.id || '')) || {};
        return {
          id: String(srv?.id || ''),
          name: String(srv?.name || ''),
          url: String(srv?.url || ''),
          enabled: srv?.enabled !== false,
          token: srv?.token ? String(srv.token) : String(prev?.token || ''),
        };
      }).filter((srv) => srv.id));
      continue;
    }
    if (v === undefined || v === null || v === '') {
      delete overrides[k];
    } else {
      overrides[k] = typeof v === 'boolean' ? String(v) : String(v);
    }
  }
  fs.mkdirSync(PATHS.data, { recursive: true });
  const tmp = `${PATHS.settings}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(overrides, null, 2), 'utf8');
  fs.renameSync(tmp, PATHS.settings);
  return publicSettings();
}

let skillCache = { mtimeMs: -1, size: -1, text: '' };

export function loadSkill() {
  try {
    const st = fs.statSync(PATHS.skill);
    if (st.mtimeMs === skillCache.mtimeMs && st.size === skillCache.size) return skillCache.text;
    const text = fs.readFileSync(PATHS.skill, 'utf8');
    skillCache = { mtimeMs: st.mtimeMs, size: st.size, text };
    return text;
  } catch {
    return '';
  }
}
