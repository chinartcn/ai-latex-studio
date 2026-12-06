/* Git 更新：检查远端提交、拉取最新代码、按 update.json 决定是否构建、重启服务 */
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';
import { PATHS } from './config.js';

const exec = promisify(execFile);
const UPDATE_FILE = path.join(PATHS.root, 'update.json');
const UI_FILE_RE = /^(src\/client\/|index\.html$|vite\.config\.js$|src\/tailwind\.js$|src\/widget-runtime\.js$|src\/widgets\.js$)/;

let state = { phase: 'idle', message: '', error: '', startedAt: 0, finishedAt: 0 };
let running = false;

export function getUpdateState() { return { ...state }; }

function git(args, opts = {}) {
  return exec('git', args, {
    cwd: PATHS.root,
    timeout: 120000,
    maxBuffer: 8 * 1024 * 1024,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    ...opts,
  });
}

function readUpdateMeta() {
  try {
    return JSON.parse(fs.readFileSync(UPDATE_FILE, 'utf8'));
  } catch {
    return null;
  }
}

function pickVersion() {
  try {
    return JSON.parse(fs.readFileSync(path.join(PATHS.root, 'package.json'), 'utf8')).version || '';
  } catch {
    return '';
  }
}

/** 读取 update.json 的 ui 字段；缺省时按本次变更文件推断 */
function uiChanged(meta, files) {
  if (meta && typeof meta.ui === 'boolean') return meta.ui;
  if (meta && Array.isArray(meta.uiFiles) && meta.uiFiles.length) return true;
  return files.some((f) => UI_FILE_RE.test(f));
}

async function branchInfo() {
  const branch = (await git(['rev-parse', '--abbrev-ref', 'HEAD'])).stdout.trim();
  let upstream = '';
  try {
    upstream = (await git(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'])).stdout.trim();
  } catch {
    upstream = `origin/${branch}`;
  }
  return { branch, upstream };
}

export async function checkUpdate() {
  const { branch, upstream } = await branchInfo();
  const current = (await git(['rev-parse', '--short', 'HEAD'])).stdout.trim();
  await git(['fetch', '--prune', 'origin'], { timeout: 90000 });
  const behind = Number((await git(['rev-list', '--count', `HEAD..${upstream}`])).stdout.trim()) || 0;
  let commits = [];
  if (behind > 0) {
    const out = (await git(['log', '--oneline', '--no-decorate', `-n`, '20', `HEAD..${upstream}`])).stdout.trim();
    commits = out ? out.split('\n') : [];
  }
  return {
    ok: true,
    version: pickVersion(),
    branch,
    upstream,
    current,
    behind,
    available: behind > 0,
    commits,
    update: readUpdateMeta(),
  };
}

function setState(patch) {
  state = { ...state, ...patch };
}

function restartSoon() {
  const entry = path.join(PATHS.root, 'src', 'server.js');
  const code = `setTimeout(function(){var cp=require('child_process');var c=cp.spawn(process.execPath,${JSON.stringify([entry])},{cwd:${JSON.stringify(PATHS.root)},detached:true,stdio:'ignore',env:process.env});c.unref();},1200);`;
  const waiter = spawn(process.execPath, ['-e', code], { detached: true, stdio: 'ignore', env: process.env });
  waiter.unref();
  setTimeout(() => process.exit(0), 400);
}

export function startUpdate() {
  if (running) return { ok: false, error: '正在更新中' };
  running = true;
  setState({ phase: 'pulling', message: '正在拉取最新代码…', error: '', startedAt: Date.now(), finishedAt: 0 });
  (async () => {
    try {
      const before = (await git(['rev-parse', 'HEAD'])).stdout.trim();
      await git(['pull', '--ff-only'], { timeout: 180000 });
      const after = (await git(['rev-parse', 'HEAD'])).stdout.trim();
      if (before === after) {
        running = false;
        setState({ phase: 'done', message: '已是最新版本', finishedAt: Date.now() });
        return;
      }
      const files = (await git(['diff', '--name-only', `${before}..${after}`])).stdout
        .trim().split('\n').filter(Boolean);
      const meta = readUpdateMeta();
      const needBuild = uiChanged(meta, files);
      if (needBuild) {
        setState({ phase: 'building', message: '检测到界面改动，正在构建前端…', uiChanged: true });
        await exec('npm', ['run', 'build'], {
          cwd: PATHS.root,
          timeout: 600000,
          maxBuffer: 32 * 1024 * 1024,
          env: process.env,
        });
      }
      setState({ phase: 'restarting', message: needBuild ? '构建完成，正在重启服务…' : '正在重启服务…', uiChanged: needBuild });
      restartSoon();
    } catch (e) {
      running = false;
      const msg = String(e?.stderr || e?.message || e).trim().slice(0, 2000);
      setState({ phase: 'error', message: '更新失败', error: msg, finishedAt: Date.now() });
    }
  })();
  return { ok: true };
}
