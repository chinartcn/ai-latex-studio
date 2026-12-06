import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { PATHS } from './config.js';
import { prepareNodeRun } from './workspace.js';

const uid = () => crypto.randomBytes(8).toString('hex');
const now = () => new Date().toISOString();
const OUT_LIMIT = 200000;
const CODE_LIMIT = 120000;
const fileOf = (id) => path.join(PATHS.jobs, `${path.basename(String(id))}.json`);
const running = new Map();

export function ensureJobsDir() {
  fs.mkdirSync(PATHS.jobs, { recursive: true });
}

function writeJob(job) {
  ensureJobsDir();
  const f = fileOf(job.id);
  try {
    fs.writeFileSync(`${f}.tmp`, JSON.stringify(job, null, 2), 'utf8');
    fs.renameSync(`${f}.tmp`, f);
  } catch { /* 持久化失败不影响任务 */ }
}

function trimText(s, limit) {
  const t = String(s || '');
  return t.length > limit ? `${t.slice(0, limit)}\n…（已截断，共 ${t.length} 字符）` : t;
}

function publicJob(job) {
  if (!job) return null;
  return {
    id: job.id,
    conversationId: job.conversationId,
    status: job.status,
    code: job.code,
    out: job.out || '',
    err: job.err || '',
    exitCode: job.exitCode,
    signal: job.signal || '',
    ms: job.ms,
    pid: job.pid,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt,
    timeoutMs: job.timeoutMs,
  };
}

export function getJob(id) {
  if (!id) return null;
  const live = running.get(String(id));
  if (live) return publicJob(live.job);
  try {
    return publicJob(JSON.parse(fs.readFileSync(fileOf(id), 'utf8')));
  } catch {
    return null;
  }
}

export function listJobs(conversationId, limit = 50, { full = false } = {}) {
  ensureJobsDir();
  const out = [];
  for (const f of fs.readdirSync(PATHS.jobs)) {
    if (!f.endsWith('.json')) continue;
    try {
      const job = JSON.parse(fs.readFileSync(path.join(PATHS.jobs, f), 'utf8'));
      if (conversationId && job.conversationId !== conversationId) continue;
      out.push(publicJob(job));
    } catch { /* skip */ }
  }
  const sorted = out
    .sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)))
    .slice(0, Math.max(1, Math.min(200, Number(limit) || 50)));
  if (full) return sorted;
  // 列表只返回摘要，完整输出由 GET /api/jobs/:id 提供
  return sorted.map((j) => ({
    id: j.id,
    conversationId: j.conversationId,
    status: j.status,
    code: String(j.code || '').slice(0, 300),
    ms: j.ms,
    pid: j.pid,
    startedAt: j.startedAt,
    finishedAt: j.finishedAt,
    exitCode: j.exitCode,
    signal: j.signal,
  }));
}

/** 服务重启后，之前标记为 running 的进程已经不存在，统一标为中断 */
export function markInterruptedJobs() {
  for (const job of listJobs(null, 500, { full: true })) {
    if (job.status !== 'running' || running.has(job.id)) continue;
    const next = { ...job, status: 'interrupted', finishedAt: now(), ms: job.ms || 0 };
    writeJob(next);
  }
}

export function startBackgroundNode({ conversationId, code, timeoutMs = 10 * 60 * 1000, allowChildProcess = false }) {
  const src = String(code || '');
  if (!src.trim()) throw new Error('代码不能为空');
  const { args, cwd, env } = prepareNodeRun(src, { allowChildProcess });
  const ms = Math.max(1000, Math.min(60 * 60 * 1000, Number(timeoutMs) || 10 * 60 * 1000));
  const job = {
    id: `job_${uid()}`,
    conversationId: conversationId || '',
    status: 'running',
    code: src.slice(0, CODE_LIMIT),
    out: '',
    err: '',
    exitCode: null,
    signal: '',
    ms: null,
    startedAt: now(),
    finishedAt: null,
    timeoutMs: ms,
  };
  writeJob(job);

  let child;
  try {
    child = spawn(process.execPath, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (e) {
    job.status = 'error';
    job.err = `启动失败：${e?.message || e}`;
    job.finishedAt = now();
    writeJob(job);
    return publicJob(job);
  }

  job.pid = child.pid;
  running.set(job.id, { child, job });
  const began = Date.now();
  let out = '';
  let err = '';
  let lastWrite = 0;
  const flush = (force = false) => {
    const t = Date.now();
    job.out = out;
    job.err = err;
    if (force || t - lastWrite > 800) {
      lastWrite = t;
      writeJob(job);
    }
  };
  const timer = setTimeout(() => {
    job.status = 'timeout';
    job.err = `${err}\n[后台任务超时 ${Math.round(ms / 1000)}s，已终止]`;
    try { child.kill('SIGKILL'); } catch { /* ignore */ }
  }, ms);

  child.stdout.on('data', (d) => {
    if (out.length < OUT_LIMIT) out += d.toString('utf8');
    flush();
  });
  child.stderr.on('data', (d) => {
    if (err.length < OUT_LIMIT) err += d.toString('utf8');
    flush();
  });
  child.on('error', (e) => {
    clearTimeout(timer);
    out = `${out}\n[进程错误] ${e.message}`;
    job.status = 'error';
    job.finishedAt = now();
    job.ms = Date.now() - began;
    flush(true);
    running.delete(job.id);
  });
  child.on('close', (code, signal) => {
    clearTimeout(timer);
    job.exitCode = code;
    job.signal = signal || '';
    job.ms = Date.now() - began;
    job.finishedAt = now();
    if (job.status === 'running') job.status = code === 0 ? 'done' : 'error';
    flush(true);
    running.delete(job.id);
  });

  return publicJob(job);
}

export function killJob(id) {
  const live = running.get(String(id));
  if (!live) return false;
  try { live.child.kill('SIGKILL'); } catch { /* ignore */ }
  return true;
}

export function jobText(job, { detail = false } = {}) {
  if (!job) return '任务不存在';
  const head = `job_id=${job.id} 状态=${job.status}${job.exitCode != null ? ` 退出码=${job.exitCode}` : ''}` +
    `${job.ms != null ? ` 耗时=${job.ms}ms` : ''}`;
  if (!detail) return `${head}；代码首行：${String(job.code || '').split('\n')[0].slice(0, 80)}`;
  const parts = [head, `开始：${job.startedAt}${job.finishedAt ? `，结束：${job.finishedAt}` : ''}`];
  if (job.code) parts.push(`代码：\n${job.code.slice(0, 6000)}`);
  if (job.out) parts.push(`stdout：\n${trimText(job.out, 4000)}`);
  if (job.err) parts.push(`stderr：\n${trimText(job.err, 4000)}`);
  if (!job.out && !job.err && job.status === 'running') parts.push('（仍在运行，暂无输出）');
  return parts.join('\n\n');
}
