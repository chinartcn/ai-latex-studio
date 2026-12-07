/* Git 更新：检查远端提交、拉取最新代码、依据 src/info.json 判断变更文件是否涉及 UI 决定构建与重启 */
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';
import { PATHS } from './config.js';

const exec = promisify(execFile);
const UPDATE_FILE = path.join(PATHS.root, 'update.json');
const INFO_FILE = path.join(PATHS.root, 'src', 'info.json');
// info.json 未列出的文件按目录约定推断（兜底，保证新增前端文件不会漏构建）
const UI_FILE_RE = /^(src\/client\/|index\.html$|vite\.config\.js$|src\/tailwind\.js$|src\/widget-runtime\.js$|src\/widgets\.js$)/;

let state = { phase: 'idle', message: '', error: '', startedAt: 0, finishedAt: 0, logs: [] };
let running = false;
const MAX_LOGS = 800;

export function getUpdateState() { return { ...state, logs: [...(state.logs || [])] }; }

function pushLog(text) {
  const chunk = String(text == null ? '' : text).replace(/\r/g, '');
  for (const line of chunk.split('\n')) {
    if (!line.trim()) continue;
    state.logs.push(`${new Date().toLocaleTimeString('zh-CN', { hour12: false })} ${line}`);
  }
  if (state.logs.length > MAX_LOGS) state.logs.splice(0, state.logs.length - MAX_LOGS);
}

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

/** 离线发行版（zip 包）通过 update.json 的 disabled 字段禁止在线更新 */
function updateDisabled(meta) {
  return Boolean(meta && (meta.disabled === true || meta.update === false));
}

export function getUpdateDisabled() {
  const meta = readUpdateMeta();
  if (!updateDisabled(meta)) return null;
  return {
    reason: meta.reason || '当前版本为离线发行版，不支持在线更新。',
  };
}

export function isUpdateDisabled() { return Boolean(getUpdateDisabled()); }

function pickVersion() {
  try {
    return JSON.parse(fs.readFileSync(path.join(PATHS.root, 'package.json'), 'utf8')).version || '';
  } catch {
    return '';
  }
}

/** 读取 src/info.json：每个文件的用途与是否 UI */
function readFileInfo() {
  try {
    const j = JSON.parse(fs.readFileSync(INFO_FILE, 'utf8'));
    return j && typeof j === 'object' ? j : {};
  } catch {
    return {};
  }
}

/**
 * 依据 src/info.json 判断本次变更是否需要构建前端。
 * info.json 中 ui=true 的文件进入构建产物；未列出的文件按目录约定兜底。
 * 不再读取 update.json 的 ui 字段。
 */
export function uiChanged(files) {
  const info = readFileInfo();
  const list = Array.isArray(files) ? files : [];
  const uiFiles = list.filter((f) => {
    const entry = info[f];
    if (entry && typeof entry.ui === 'boolean') return entry.ui;
    return UI_FILE_RE.test(f);
  });
  return { need: uiFiles.length > 0, uiFiles };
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
  const lock = getUpdateDisabled();
  if (lock) {
    return {
      ok: true,
      disabled: true,
      reason: lock.reason,
      version: pickVersion(),
      available: false,
      behind: 0,
      commits: [],
      current: '',
      branch: '',
      upstream: '',
    };
  }
  const { branch, upstream } = await branchInfo();
  const current = (await git(['rev-parse', '--short', 'HEAD'])).stdout.trim();
  await git(['fetch', '--prune', 'origin'], { timeout: 90000 });
  const behind = Number((await git(['rev-list', '--count', `HEAD..${upstream}`])).stdout.trim()) || 0;
  let commits = [];
  if (behind > 0) {
    const out = (await git([
      'log', '--oneline', '--no-decorate', '--no-color', '-n', '20', `HEAD..${upstream}`,
    ])).stdout;
    // 归一化：去掉可能的 ANSI 色码（个别 git 全局配置会强制着色）、\r（Windows/Termux CRLF）与空行
    commits = out
      .replace(/\x1b\[[0-9;]*m/g, '')
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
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

function runNpm(args, { doneMsg, failLabel }) {
  return new Promise((resolve, reject) => {
    pushLog(`$ npm ${args.join(' ')}`);
    const child = spawn('npm', args, { cwd: PATHS.root, env: process.env });
    let settled = false;
    const finish = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) reject(err); else resolve();
    };
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch { /* ignore */ }
      finish(new Error(`${failLabel}超时（600 秒）`));
    }, 600000);
    child.stdout.on('data', (buf) => pushLog(buf.toString()));
    child.stderr.on('data', (buf) => pushLog(buf.toString()));
    child.on('error', (e) => finish(e));
    child.on('close', (code) => {
      if (code === 0) {
        pushLog(doneMsg);
        finish();
      } else {
        finish(new Error(`${failLabel}失败（退出码 ${code}）`));
      }
    });
  });
}

const runBuild = () => runNpm(['run', 'build'], { doneMsg: '构建完成', failLabel: '构建' });
const runInstall = () => runNpm(['install', '--no-audit', '--no-fund'], { doneMsg: '依赖安装完成', failLabel: '依赖安装' });

/**
 * npm install 会清掉 setup.sh 用 --no-save 补装的原生平台包（Tectonic android 二进制、画布后备等），
 * 这里在更新后探测并补回；失败仅记日志，不阻断更新。
 */
async function healNativeDeps() {
  // 1) node-tectonic 平台二进制（Termux 走系统 pkg 安装的 tectonic，npm 清不掉，存在则直接跳过）
  const sysTectonic = await exec('tectonic', ['--version'], { timeout: 10000 })
    .then(() => true).catch(() => false);
  if (!sysTectonic) {
    const tectonicOk = await exec(process.execPath, ['-e',
      "try{const t=require('node-tectonic');process.exit(require('fs').existsSync(t.binaryPath())?0:1)}catch(e){process.exit(0)}"],
    { cwd: PATHS.root }).then(() => true).catch(() => false);
    if (!tectonicOk) {
      try {
        const pkg = (await exec(process.execPath, ['-e',
          "try{process.stdout.write(require('node-tectonic').platformPackageName()||'')}catch(e){}"],
        { cwd: PATHS.root })).stdout.trim();
        if (pkg) {
          pushLog(`Tectonic 平台二进制缺失，补装 ${pkg}…`);
          await runNpm(['install', '--no-save', '--include=optional', pkg],
            { doneMsg: 'Tectonic 平台包已补齐', failLabel: 'Tectonic 平台包补装' });
        }
      } catch (e) {
        pushLog(`Tectonic 平台包补装失败（TikZ 图形可能不可用）：${String(e?.message || e).slice(0, 300)}`);
      }
    }
  }
  // 2) 画布后端（@napi-rs/canvas 缺平台绑定时回退 canvas-termux / canvas）
  const canvasOk = await exec(process.execPath, ['-e',
    "import('./src/canvas.js').then(m=>m.canvasBackendInfo()).then(i=>i&&i.name?process.exit(0):process.exit(1)).catch(()=>process.exit(1))"],
  { cwd: PATHS.root }).then(() => true).catch(() => false);
  if (!canvasOk) {
    pushLog('画布后端缺失，补装 @irithell-js/canvas-termux…');
    try {
      await runNpm(['install', '--no-save', '@irithell-js/canvas-termux'],
        { doneMsg: '画布后备已补齐', failLabel: '画布后备补装' });
    } catch (e) {
      pushLog(`画布后备补装失败（画布工具不可用）：${String(e?.message || e).slice(0, 300)}`);
    }
  }
}

export function startUpdate() {
  if (running) return { ok: false, error: '正在更新中' };
  const lock = getUpdateDisabled();
  if (lock) return { ok: false, disabled: true, error: lock.reason };
  running = true;
  setState({ phase: 'pulling', message: '正在拉取最新代码…', error: '', startedAt: Date.now(), finishedAt: 0, uiChanged: false, logs: [] });
  pushLog('开始更新');
  (async () => {
    try {
      const before = (await git(['rev-parse', 'HEAD'])).stdout.trim();
      pushLog(`当前提交 ${before.slice(0, 10)}`);
      pushLog('$ git pull --ff-only');
      const pull = await git(['pull', '--ff-only'], { timeout: 180000 });
      if (pull.stdout) pushLog(pull.stdout);
      if (pull.stderr) pushLog(pull.stderr);
      const after = (await git(['rev-parse', 'HEAD'])).stdout.trim();
      if (before === after) {
        running = false;
        setState({ phase: 'done', message: '已是最新版本', finishedAt: Date.now() });
        pushLog('已是最新版本，无需更新');
        return;
      }
      pushLog(`更新到提交 ${after.slice(0, 10)}`);
      const files = (await git(['diff', '--name-only', `${before}..${after}`])).stdout
        .trim().split('\n').filter(Boolean);
      pushLog(`变更文件 ${files.length} 个`);
      files.slice(0, 80).forEach((f) => pushLog(`  ${f}`));
      if (files.length > 80) pushLog(`  …另有 ${files.length - 80} 个文件`);
      // 依赖清单有变化：先 npm install，再构建（新依赖可能被构建引用）
      const needInstall = files.some((f) => f === 'package.json' || f === 'package-lock.json');
      if (needInstall) {
        setState({ phase: 'installing', message: '依赖清单有变化，正在安装 npm 依赖…' });
        pushLog('检测到 package.json / package-lock.json 变化，执行 npm install');
        await runInstall();
      }
      // npm install 可能清掉 --no-save 的原生补齐包（画布后备等），探测补回
      await healNativeDeps();
      const { need: needBuild, uiFiles } = uiChanged(files);
      if (needBuild) {
        pushLog(`依据 src/info.json，以下变更涉及 UI，需要构建：${uiFiles.slice(0, 20).join('、')}${uiFiles.length > 20 ? ` …共 ${uiFiles.length} 个` : ''}`);
        setState({ phase: 'building', message: '检测到界面改动，正在构建前端…', uiChanged: true });
        pushLog('检测到界面改动，开始构建前端');
        await runBuild();
      } else {
        pushLog('依据 src/info.json，本次变更均不涉及 UI，跳过构建');
      }
      setState({
        phase: 'restarting',
        message: needBuild ? '构建完成，正在重启服务…' : needInstall ? '依赖安装完成，正在重启服务…' : '正在重启服务…',
        uiChanged: needBuild,
      });
      pushLog('正在重启服务…');
      restartSoon();
    } catch (e) {
      running = false;
      const msg = String(e?.stderr || e?.message || e).trim().slice(0, 4000);
      pushLog(`更新失败：${msg}`);
      setState({ phase: 'error', message: '更新失败', error: msg, finishedAt: Date.now() });
    }
  })();
  return { ok: true };
}
