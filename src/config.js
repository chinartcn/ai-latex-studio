import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(HERE, '..');
export const PATHS = {
  root: ROOT,
  env: path.join(ROOT, '.env'),
  envExample: path.join(ROOT, '.env.example'),
  skill: path.join(ROOT, 'skill.md'),
  settings: path.join(ROOT, 'data', 'settings.json'),
  db: path.join(ROOT, 'data', 'db.json'),
  data: path.join(ROOT, 'data'),
  conversations: path.join(ROOT, 'data', 'conversations'),
  uploads: path.join(ROOT, 'data', 'uploads'),
  memories: path.join(ROOT, 'data', 'memories.json'),
  widgets: path.join(ROOT, 'data', 'widgets'),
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
  MAX_TOOL_ROUNDS: '60',
  SUBAGENT_MAX_ROUNDS: '40',
  INPUT_COLLAPSE_LINES: '6',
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
  s.MAX_TOOL_ROUNDS = Math.max(1, Math.min(200, Number(env('MAX_TOOL_ROUNDS')) || 60));
  s.SUBAGENT_MAX_ROUNDS = Math.max(1, Math.min(200, Number(env('SUBAGENT_MAX_ROUNDS')) || 40));
  s.INPUT_COLLAPSE_LINES = Math.max(0, Math.min(50, Number(env('INPUT_COLLAPSE_LINES')) || 0));
  s.OPENAI_TEMPERATURE = Number(s.OPENAI_TEMPERATURE);
  return s;
}

export function publicSettings() {
  const s = getSettings();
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
  };
}

export function updateSettings(patch) {
  for (const [k, v] of Object.entries(patch)) {
    if (!SETTING_KEYS.includes(k)) continue;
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

export function loadSkill() {
  try {
    return fs.readFileSync(PATHS.skill, 'utf8');
  } catch {
    return '';
  }
}
