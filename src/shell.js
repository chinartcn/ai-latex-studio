/**
 * Shell 工具的执行与权限控制。
 *
 * 三种模式（在设置里切换）：
 *   readonly   只读：仅允许白名单内的读取命令，禁止重定向/管道/写操作
 *   workspace  标准：命令在 workspace/ 内执行，拒绝明显指向工作区外的路径
 *   full       完全控制：任意命令，但每次执行前需要用户在页面弹窗确认（由服务端处理）
 *
 * 注意：workspace 模式是“软约束”，不是操作系统级沙箱；不要在其中执行不可信代码。
 */
import { execFile } from 'node:child_process';
import path from 'node:path';
import { PATHS } from './config.js';

const MAX_OUTPUT = 20000;
const DEFAULT_TIMEOUT = 30000;

const READONLY_COMMANDS = new Set([
  'ls', 'cat', 'head', 'tail', 'grep', 'rg', 'wc', 'pwd', 'file', 'stat',
  'du', 'df', 'tree', 'find', 'which', 'echo', 'sort', 'uniq', 'cut', 'diff', 'jq',
  'git',
]);
const GIT_READONLY = new Set(['status', 'log', 'diff', 'show', 'branch', 'remote', 'rev-parse', 'ls-files', 'blame', 'tag']);
const READONLY_DENY_FLAGS = /(^|\s)(-delete|-exec|-execdir|-ok|-okdir|-i\b|-w\b|--output|-o\b)(\s|$)/;
const SHELL_META = /[;&|<>`$\n\r]/;
const ABS_OUTSIDE = /(^|\s)(\/(?!workspace(\/|\s|$))|~)/;

function tokenize(command) {
  const tokens = String(command).match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g) || [];
  return tokens.map((t) => t.replace(/^["']|["']$/g, ''));
}

function hasOutsidePath(command) {
  if (ABS_OUTSIDE.test(command)) return true;
  return /(^|[\s"'=])(\.\.\/|\.\.\s|\.\.$)/.test(command);
}

function checkReadonly(command) {
  if (SHELL_META.test(command)) {
    throw new Error('只读模式不允许管道、重定向、命令串联或变量展开');
  }
  if (READONLY_DENY_FLAGS.test(command)) {
    throw new Error('只读模式不允许执行/写入类参数（-exec、-delete、-i、--output 等）');
  }
  if (hasOutsidePath(command)) {
    throw new Error('只读模式只允许访问 workspace/ 内的相对路径');
  }
  const tokens = tokenize(command);
  const bin = tokens[0];
  if (!bin) throw new Error('命令为空');
  if (!READONLY_COMMANDS.has(bin)) {
    throw new Error(`只读模式不允许执行 ${bin}。需要写入或运行代码时，请切换到「工作区」或「完全控制」`);
  }
  if (bin === 'git' && tokens[1] && !GIT_READONLY.has(tokens[1])) {
    throw new Error(`只读模式只允许 git ${[...GIT_READONLY].join('/')}`);
  }
}

function checkWorkspace(command) {
  if (/(^|\s)sudo(\s|$)/.test(command) || /(^|\s)su(\s|$)/.test(command)) {
    throw new Error('工作区模式不允许使用 sudo/su');
  }
  if (hasOutsidePath(command)) {
    throw new Error('工作区模式只允许 workspace/ 内的路径；需要访问系统其他位置请切换到「完全控制」');
  }
}

const clip = (s) => {
  const t = String(s || '');
  return t.length > MAX_OUTPUT ? `${t.slice(0, MAX_OUTPUT)}\n…（输出已截断，共 ${t.length} 字符）` : t;
};

export function explainMode(mode) {
  return ({
    readonly: '只读（仅允许读取 workspace/ 的命令）',
    workspace: '工作区内修改（命令在 workspace/ 执行）',
    full: '完全控制（每次执行需弹窗确认）',
  }[mode] || mode);
}

const DANGEROUS_CMD = /(^|[\s;&|(])(rm|rmdir|unlink|shred|dd|mkfs(\.[a-z0-9]+)?|wipefs|shutdown|reboot|halt|poweroff|kill|pkill|killall|chmod|chown|chgrp|mv|truncate|tee|sudo|su)(?![\w-])/i;
const DANGEROUS_GIT = /\bgit\s+(reset\s+--hard|clean\s+-[a-z]*f|checkout\s+--|push\s+(--force|-f))\b/i;

/** 粗略判断命令是否具有破坏性，用于「仅危险确认」策略 */
export function isDangerousCommand(command) {
  const cmd = String(command || '');
  if (DANGEROUS_CMD.test(cmd) || DANGEROUS_GIT.test(cmd)) return true;
  if (/(^|[^>])>>?\s*\S/.test(cmd)) return true; // 输出重定向写入
  if (/\|\s*(sh|bash|zsh|dash)\b/i.test(cmd)) return true; // 管道执行脚本
  if (/sed\s+-i|perl\s+-i/i.test(cmd)) return true;
  return false;
}

export async function runShell(command, { mode = 'readonly', timeoutMs, cwd } = {}) {
  const cmd = String(command || '').trim();
  if (!cmd) throw new Error('command 不能为空');
  if (cmd.length > 4000) throw new Error('command 过长（最多 4000 字符）');

  if (mode === 'readonly') checkReadonly(cmd);
  else if (mode === 'workspace') checkWorkspace(cmd);
  else if (mode !== 'full') throw new Error(`未知权限模式：${mode}`);

  let workdir = PATHS.workspace;
  const rel = String(cwd || '').trim();
  if (rel) {
    const target = path.resolve(PATHS.workspace, rel);
    const base = path.resolve(PATHS.workspace);
    if (target !== base && !target.startsWith(base + path.sep)) {
      throw new Error('cwd 必须是 workspace/ 内的相对路径');
    }
    workdir = target;
  }

  const timeout = Math.max(1000, Math.min(120000, Number(timeoutMs) || DEFAULT_TIMEOUT));

  return await new Promise((resolve) => {
    execFile('/bin/sh', ['-lc', cmd], {
      cwd: workdir,
      timeout,
      maxBuffer: 4 * 1024 * 1024,
      env: { ...process.env, PWD: workdir },
    }, (err, stdout, stderr) => {
      const code = err?.code ?? (err?.killed ? 124 : 0);
      const parts = [];
      if (stdout) parts.push(`stdout:\n${clip(stdout)}`);
      if (stderr) parts.push(`stderr:\n${clip(stderr)}`);
      if (err?.killed) parts.push(`命令超时（${timeout}ms）已终止`);
      else if (err && err.code == null) parts.push(`执行失败：${err.message}`);
      parts.push(`退出码：${code}`);
      resolve(parts.join('\n'));
    });
  });
}
