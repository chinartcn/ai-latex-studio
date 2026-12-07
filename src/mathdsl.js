/* .math 脚本（Math DSL）解释器：
   - 低级：mathjs 数值表达式、变量、函数定义、print
   - 高级：nerdamer 符号命令 simplify/expand/factor/solve/diff/integrate/defint/limit/subst
   - 控制流：if / else if / else、for、while、break、continue
   - 数值变量会自动代入符号命令，符号结果可再赋给变量继续使用 */

import nerdamer from 'nerdamer';
import fs from 'node:fs';
import path from 'node:path';
import { PATHS } from './config.js';
import { createMathScope, evaluateInScope, evaluateValueInScope, formatNumber, mathEngine } from './math.js';
import { symbolicCompute } from './symbolic.js';

const SYMBOLIC_COMMANDS = new Set([
  'simplify', 'expand', 'factor', 'solve', 'diff', 'integrate', 'defint', 'limit', 'subst', 'substitute',
]);

const MAX_STEPS = 5000000;
const MAX_LOOP = 200000;
const MAX_OUTPUT = 200;
const MAX_SPILL_LINES = 200000;
const MAX_MS = 30000;
const BREAK = Symbol('break');
const CONTINUE = Symbol('continue');
const RETURN = Symbol('return');
const MATH_FILE_MAX = 256 * 1024;
const mathModuleCache = new Map();

function stripComment(line) {
  return String(line)
    .replace(/(^|\s)#.*$/, '$1')
    .replace(/(^|\s)\/\/.*$/, '$1');
}

/** 按顶层分隔符切分，忽略括号/花括号/方括号内部 */
function splitTopLevel(text, sep) {
  const parts = [];
  let buf = '';
  let depth = 0;
  let quote = '';
  for (const ch of String(text)) {
    if (quote) {
      buf += ch;
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; buf += ch; continue; }
    if (ch === '(' || ch === '[' || ch === '{') depth += 1;
    else if (ch === ')' || ch === ']' || ch === '}') depth = Math.max(0, depth - 1);
    if (ch === sep && depth === 0) {
      parts.push(buf);
      buf = '';
    } else {
      buf += ch;
    }
  }
  parts.push(buf);
  return parts.map((s) => s.trim()).filter(Boolean);
}

function parseCall(statement) {
  const m = /^([A-Za-z_][A-Za-z0-9_]*)\s*\(([\s\S]*)\)$/.exec(statement);
  if (!m) return null;
  return { name: m[1], args: splitTopLevel(m[2], ',') };
}

function formatValue(value) {
  if (typeof value === 'number') return formatNumber(value);
  if (Array.isArray(value)) {
    return value.length > 12 ? `[数组 ${value.length} 项]` : JSON.stringify(value);
  }
  return String(value);
}

function applySubstitutions(expression, subs) {
  const keys = Object.keys(subs);
  if (!keys.length) return expression;
  return nerdamer(expression, subs).toString();
}

function numericSubstitutions(scope, names, exclude) {
  const subs = {};
  for (const name of names) {
    if (name === exclude) continue;
    const value = scope[name];
    if (typeof value === 'number' && Number.isFinite(value)) subs[name] = value;
  }
  return subs;
}

function symbolicArgs(call) {
  const op = call.name === 'subst' ? 'substitute' : call.name;
  const args = call.args;
  const expression = String(args[0] || '').trim();
  if (!expression) throw new Error(`${call.name} 缺少表达式`);

  if (op === 'simplify' || op === 'expand' || op === 'factor') {
    return { operation: op, expression };
  }
  if (op === 'solve') {
    return { operation: op, expression, variable: String(args[1] || 'x').trim() };
  }
  if (op === 'diff') {
    const variable = String(args[1] || 'x').trim();
    const order = args[2] ? Number(args[2]) : 1;
    return { operation: op, expression, variable, order };
  }
  if (op === 'integrate') {
    return { operation: op, expression, variable: String(args[1] || 'x').trim() };
  }
  if (op === 'defint') {
    if (args.length >= 4) {
      return { operation: op, expression, variable: String(args[1]).trim(), lower: args[2], upper: args[3] };
    }
    if (args.length === 3) {
      return { operation: op, expression, variable: 'x', lower: args[1], upper: args[2] };
    }
    throw new Error('defint 用法：defint(表达式, 变量, 下限, 上限) 或 defint(表达式, 下限, 上限)');
  }
  if (op === 'limit') {
    if (args.length >= 3) {
      return { operation: op, expression, variable: String(args[1]).trim(), at: args[2] };
    }
    if (args.length === 2) {
      return { operation: op, expression, variable: 'x', at: args[1] };
    }
    throw new Error('limit 用法：limit(表达式, 变量, 趋近点) 或 limit(表达式, 趋近点)');
  }
  if (op === 'substitute') {
    if (args.length < 3) throw new Error('subst 用法：subst(表达式, 变量, 值)');
    const variable = String(args[1]).trim();
    return {
      operation: op,
      expression,
      variable,
      substitutions: { [variable]: String(args[2]).trim() },
    };
  }
  throw new Error(`未知符号命令：${call.name}`);
}

/* ----------------------------- 词法 / 语法 ----------------------------- */

/** 生成语句、{、} 三类 token；括号内的 { } 不当作块 */
function tokenizeScript(source) {
  const tokens = [];
  let buf = '';
  let startLine = 0;
  let line = 1;
  let paren = 0;
  let quote = '';

  const flush = () => {
    const text = buf.trim();
    if (text) tokens.push({ type: 'stmt', text, line: startLine || line });
    buf = '';
    startLine = 0;
  };

  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (quote) {
      buf += ch;
      if (ch === '\\' && i + 1 < source.length) { buf += source[i + 1]; i += 1; continue; }
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") {
      if (!buf.trim()) startLine = line;
      quote = ch;
      buf += ch;
      continue;
    }
    if (ch === '(' || ch === '[') {
      if (!buf.trim()) startLine = line;
      paren += 1;
      buf += ch;
      continue;
    }
    if (ch === ')' || ch === ']') {
      paren = Math.max(0, paren - 1);
      buf += ch;
      continue;
    }
    if (paren === 0 && (ch === '{' || ch === '}' || ch === ';' || ch === '\n' || ch === '\r')) {
      flush();
      if (ch === '{' || ch === '}') tokens.push({ type: ch === '{' ? 'lbrace' : 'rbrace', line });
      if (ch === '\n') line += 1;
      continue;
    }
    if (ch === '\n') {
      line += 1;
      buf += ' ';
      continue;
    }
    if (!buf.trim() && ch.trim()) startLine = line;
    buf += ch;
  }
  flush();
  return tokens;
}

function parseNodes(tokens, start, stopAtBrace) {
  let i = start;
  const nodes = [];
  while (i < tokens.length) {
    const t = tokens[i];
    if (t.type === 'rbrace') {
      if (stopAtBrace) return { nodes, next: i + 1 };
      throw new Error(`第 ${t.line} 行：多余的 }`);
    }
    if (t.type === 'lbrace') throw new Error(`第 ${t.line} 行：意外的 {`);

    const text = t.text;
    if (/^if\b/.test(text)) {
      const r = parseIf(tokens, i, text.replace(/^if\b/, '').trim(), t.line);
      nodes.push(r.node);
      i = r.next;
      continue;
    }
    const defMatch = /^(export\s+)?def\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]*)\)$/.exec(text);
    if (defMatch) {
      if (tokens[i + 1]?.type !== 'lbrace') throw new Error(`第 ${t.line} 行：def 后需要 {`);
      const body = parseNodes(tokens, i + 2, true);
      nodes.push({
        type: 'def',
        name: defMatch[2],
        params: splitTopLevel(defMatch[3], ','),
        exported: Boolean(defMatch[1]),
        body: body.nodes,
        line: t.line,
      });
      i = body.next;
      continue;
    }
    if (/^import\b/.test(text)) {
      const m = /^import\s+(['"])([^'"]+)\1$/.exec(text);
      if (!m) throw new Error(`第 ${t.line} 行：import 用法为 import "other.math"`);
      nodes.push({ type: 'import', spec: m[2], line: t.line });
      i += 1;
      continue;
    }
    if (/^return\b/.test(text)) {
      nodes.push({ type: 'return', expr: text.slice(6).trim(), line: t.line });
      i += 1;
      continue;
    }
    if (/^for\b/.test(text)) {
      const r = parseLoop(tokens, i, 'for', text, t.line);
      nodes.push(r.node);
      i = r.next;
      continue;
    }
    if (/^while\b/.test(text)) {
      const r = parseLoop(tokens, i, 'while', text, t.line);
      nodes.push(r.node);
      i = r.next;
      continue;
    }
    if (text === 'break') { nodes.push({ type: 'break', line: t.line }); i += 1; continue; }
    if (text === 'continue') { nodes.push({ type: 'continue', line: t.line }); i += 1; continue; }
    if (/^else\b/.test(text)) throw new Error(`第 ${t.line} 行：else 缺少对应的 if`);

    nodes.push({ type: 'stmt', text, line: t.line });
    i += 1;
  }
  if (stopAtBrace) throw new Error('缺少 }');
  return { nodes, next: i };
}

function parseIf(tokens, i, cond, line) {
  if (!cond) throw new Error(`第 ${line} 行：if 缺少条件`);
  if (tokens[i + 1]?.type !== 'lbrace') throw new Error(`第 ${line} 行：if 条件后需要 {`);
  const body = parseNodes(tokens, i + 2, true);
  let next = body.next;
  let elseNodes = null;

  const t = tokens[next];
  if (t && t.type === 'stmt' && /^else\b/.test(t.text)) {
    const rest = t.text.slice(4).trim();
    if (!rest) {
      if (tokens[next + 1]?.type !== 'lbrace') throw new Error(`第 ${t.line} 行：else 后需要 {`);
      const eb = parseNodes(tokens, next + 2, true);
      elseNodes = eb.nodes;
      next = eb.next;
    } else if (/^if\b/.test(rest)) {
      const nested = parseIf(tokens, next, rest.replace(/^if\b/, '').trim(), t.line);
      elseNodes = [nested.node];
      next = nested.next;
    } else {
      throw new Error(`第 ${t.line} 行：else 后只能接 { 或 if`);
    }
  }

  return { node: { type: 'if', cond, then: body.nodes, else: elseNodes, line }, next };
}

function parseLoop(tokens, i, kind, text, line) {
  const header = kind === 'for' ? text : text.replace(/^while\b/, '').trim();
  if (kind === 'while' && !header) throw new Error(`第 ${line} 行：while 缺少条件`);
  if (tokens[i + 1]?.type !== 'lbrace') throw new Error(`第 ${line} 行：${kind} 后需要 {`);
  const body = parseNodes(tokens, i + 2, true);
  return { node: { type: kind, header, body: body.nodes, line }, next: body.next };
}

/* ------------------------------------------------------------------
 * 简易 JIT：把“直线型” for 循环体翻译成原生 JS（只支持数值表达式/赋值），
 * 循环次数多时避免每轮走 mathjs 解释器。任何不支持的写法都会安全回退。
 * ------------------------------------------------------------------ */
const JIT_FUNCS = {
  sin: 'Math.sin', cos: 'Math.cos', tan: 'Math.tan',
  asin: 'Math.asin', acos: 'Math.acos', atan: 'Math.atan', atan2: 'Math.atan2',
  sinh: 'Math.sinh', cosh: 'Math.cosh', tanh: 'Math.tanh',
  exp: 'Math.exp', ln: 'Math.log', log10: 'Math.log10', log2: 'Math.log2', log: 'Math.log',
  sqrt: 'Math.sqrt', cbrt: 'Math.cbrt', abs: 'Math.abs',
  floor: 'Math.floor', ceil: 'Math.ceil', round: 'Math.round', sign: 'Math.sign',
  min: 'Math.min', max: 'Math.max', pow: 'Math.pow', hypot: 'Math.hypot',
};
const JIT_CONSTS = {
  pi: 'Math.PI', PI: 'Math.PI', e: 'Math.E', E: 'Math.E',
  tau: '(2 * Math.PI)', phi: '((1 + Math.sqrt(5)) / 2)',
};

/** 把 math 表达式翻译为 JS；不支持时抛错，由调用方回退到解释执行 */
function jitExpr(expr, scope, known) {
  const s = String(expr);
  let i = 0;
  const skip = () => { while (i < s.length && /\s/.test(s[i])) i += 1; };
  const has = (name) => Object.prototype.hasOwnProperty.call(scope, name);

  function parseExpr() {
    let code = parseTerm();
    for (;;) {
      skip();
      const ch = s[i];
      if (ch !== '+' && ch !== '-') return code;
      i += 1;
      code = `(${code} ${ch} ${parseTerm()})`;
    }
  }
  function parseTerm() {
    let code = parseUnary();
    for (;;) {
      skip();
      const ch = s[i];
      if (ch !== '*' && ch !== '/') return code;
      i += 1;
      code = `(${code} ${ch} ${parseUnary()})`;
    }
  }
  function parseUnary() {
    skip();
    if (s[i] === '+') { i += 1; return parseUnary(); }
    if (s[i] === '-') { i += 1; return `(-${parseUnary()})`; }
    return parsePower();
  }
  function parsePower() {
    const base = parseAtom();
    skip();
    if (s[i] !== '^') return base;
    i += 1;
    return `Math.pow(${base}, ${parseUnary()})`;
  }
  function parseAtom() {
    skip();
    const ch = s[i];
    if (ch === '(') {
      i += 1;
      const inner = parseExpr();
      skip();
      if (s[i] !== ')') throw new Error('缺少右括号');
      i += 1;
      return `(${inner})`;
    }
    const num = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(s.slice(i));
    if (num) { i += num[0].length; return num[0]; }
    const idm = /^[A-Za-z_][A-Za-z0-9_]*/.exec(s.slice(i));
    if (!idm) throw new Error(`不支持的片段：${s.slice(i)}`);
    const name = idm[0];
    i += name.length;
    skip();
    if (s[i] === '(') {
      if (has(name)) throw new Error(`作用域函数 ${name} 不支持 JIT`);
      i += 1;
      const args = [];
      skip();
      if (s[i] === ')') i += 1;
      else {
        for (;;) {
          args.push(parseExpr());
          skip();
          if (s[i] === ',') { i += 1; continue; }
          if (s[i] === ')') { i += 1; break; }
          throw new Error('函数参数需要逗号分隔');
        }
      }
      if (!args.length) throw new Error(`函数 ${name} 缺少参数`);
      if ((name === 'log' || name === 'ln') && args.length === 2) {
        return `(Math.log(${args[0]}) / Math.log(${args[1]}))`;
      }
      const fn = JIT_FUNCS[name];
      if (!fn) throw new Error(`函数 ${name} 不支持 JIT`);
      return `${fn}(${args.join(', ')})`;
    }
    if (has(name)) {
      const v = scope[name];
      if (typeof v !== 'number' && typeof v !== 'boolean') throw new Error(`变量 ${name} 不是数值`);
      return `S[${JSON.stringify(name)}]`;
    }
    if (JIT_CONSTS[name]) return JIT_CONSTS[name];
    if (known.has(name)) return `S[${JSON.stringify(name)}]`;
    throw new Error(`未定义变量 ${name}`);
  }

  const out = parseExpr();
  skip();
  if (i < s.length) throw new Error(`不支持的字符：${s[i]}`);
  return out;
}

/** 尝试把 for 循环编译成原生 JS；成功返回被赋值的变量名，失败返回 null */
function tryJitForLoop(node, spec, start, end, stepValue, scope) {
  const assigned = [];
  const stmts = [];
  const known = new Set([...Object.keys(scope), spec.name]);
  for (const item of node.body) {
    if (item.type !== 'stmt') return null;
    const text = String(item.text || '').trim();
    if (!text) continue;
    if (/^(?:print|show|display)\s*\(/.test(text)) return null;
    const assign = /^([A-Za-z_][A-Za-z0-9_]*)\s*=(?!=)\s*([\s\S]+)$/.exec(text);
    try {
      if (assign) {
        stmts.push('S[' + JSON.stringify(assign[1]) + '] = ' + jitExpr(assign[2], scope, known) + ';');
        known.add(assign[1]);
        assigned.push(assign[1]);
      } else {
        stmts.push('void (' + jitExpr(text, scope, known) + ');');
      }
    } catch {
      return null;
    }
  }
  const cond = stepValue > 0 ? '__i <= end' : '__i >= end';
  const code = 'for (let __i = start; ' + cond + '; __i += step) {\n'
    + 'S[' + JSON.stringify(spec.name) + '] = __i;\n' + stmts.join('\n') + '\n}';
  let fn;
  try {
    fn = new Function('S', 'start', 'end', 'step', code);
  } catch {
    return null;
  }
  const snapshot = { ...scope };
  try {
    fn(scope, start, end, stepValue);
  } catch {
    for (const key of Object.keys(scope)) delete scope[key];
    Object.assign(scope, snapshot);
    return null;
  }
  return assigned;
}

/* ------------------------- 模块：import / export ------------------------- */

function resolveMathImport(spec, fromFile) {
  const clean = String(spec || '').trim();
  if (!/\.math$/i.test(clean)) throw new Error(`import 只支持 .math 文件：${spec}`);
  const base = fromFile && !String(fromFile).startsWith('<') ? path.dirname(fromFile) : PATHS.workspace;
  const candidates = path.isAbsolute(clean)
    ? [path.normalize(clean)]
    : [path.resolve(base, clean), path.resolve(PATHS.workspace, clean)];
  const abs = candidates.find((p) => fs.existsSync(p));
  if (!abs) throw new Error(`找不到 .math 文件：${spec}`);
  const rel = path.relative(PATHS.workspace, abs);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`import 只能引用 workspace 内的 .math 文件：${spec}`);
  }
  return abs;
}

/** 检查模块及其依赖是否仍与磁盘一致 */
function mathModuleFresh(file, seen = new Set()) {
  const abs = path.resolve(file);
  if (seen.has(abs)) return true;
  seen.add(abs);
  const cached = mathModuleCache.get(abs);
  if (!cached) return false;
  let st;
  try { st = fs.statSync(abs); } catch { return false; }
  if (cached.mtimeMs !== st.mtimeMs || cached.size !== st.size) return false;
  return (cached.deps || []).every((dep) => mathModuleFresh(dep, seen));
}

/** 加载 .math 模块，返回导出的函数（带 call 方法）；按文件与依赖 mtime/size 缓存 */
export function loadMathModule(abs, stack = new Set()) {
  const file = path.resolve(abs);
  if (stack.has(file)) throw new Error(`.math import 出现循环引用：${path.relative(PATHS.workspace, file)}`);
  let st;
  try { st = fs.statSync(file); } catch { throw new Error(`找不到 .math 文件：${abs}`); }
  const cached = mathModuleCache.get(file);
  if (cached && mathModuleFresh(file)) return cached;
  if (st.size > MATH_FILE_MAX) throw new Error(`.math 文件不能超过 256KB：${path.basename(file)}`);
  const source = fs.readFileSync(file, 'utf8');
  const res = runMathScript(source, {
    filename: file,
    silent: true,
    importStack: new Set([...stack, file]),
  });
  const mod = {
    file,
    exports: res.exports || {},
    deps: res.imports || [],
    touch: typeof res.touch === 'function' ? res.touch : null,
    mtimeMs: st.mtimeMs,
    size: st.size,
  };
  mathModuleCache.set(file, mod);
  return mod;
}

/** 供 .canvas 使用：把 .math 的 export def 编译成可调用函数 */
const CANVAS_RESERVED_NAMES = new Set([
  'rect', 'circle', 'ellipse', 'line', 'bezier', 'spline', 'curve', 'polygon', 'polyline',
  'arc', 'star', 'plot', 'implicit', 'text', 'path', 'image', 'clear', 'background', 'call',
  'draw', 'loadImage', 'width', 'height', 'ctx', 'canvas', 'vars', 'setVar', 'getVar', '__mathCall',
]);

export function canvasMathImport(spec, fromFile) {
  const abs = resolveMathImport(spec, fromFile);
  const mod = loadMathModule(abs);
  const names = Object.keys(mod.exports);
  if (!names.length) throw new Error(`.math 文件没有 export def：${spec}`);
  const conflict = names.find((name) => CANVAS_RESERVED_NAMES.has(name));
  if (conflict) {
    throw new Error(`.math 导出的函数名与画布内置冲突：${conflict}（${spec}），请改名后再 import`);
  }
  const key = path.relative(PATHS.workspace, abs).replace(/\\/g, '/');
  const code = names.map((name) => (
    `function ${name}(...__args) { return __mathCall(${JSON.stringify(key)}, ${JSON.stringify(name)}, __args); }`
  )).join('\n');
  return { file: abs, names, code };
}

/** 把 workspace 内的 .math 相对路径解析成绝对路径，并阻止越界访问 */
export function resolveMathModulePath(file) {
  const clean = String(file || '').trim();
  if (!clean) throw new Error('需要 .math 文件路径');
  const abs = path.isAbsolute(clean) ? path.normalize(clean) : path.resolve(PATHS.workspace, clean);
  const rel = path.relative(PATHS.workspace, abs);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error('只能引用 workspace 内的 .math 文件');
  }
  return abs;
}

/** 列出 .math 模块导出的函数名，供 ore.math.import 等 JS 运行时使用 */
export function listMathModuleExports(file) {
  const abs = resolveMathModulePath(file);
  if (!/\.math$/i.test(abs)) throw new Error(`只支持 .math 文件：${file}`);
  const mod = loadMathModule(abs);
  const names = Object.keys(mod.exports || {});
  if (!names.length) throw new Error(`.math 文件没有 export def：${file}`);
  return {
    file: path.relative(PATHS.workspace, abs).replace(/\\/g, '/'),
    name: path.basename(abs, path.extname(abs)),
    names,
  };
}

/** 画布运行时调用 .math 导出函数 */
export function callMathModuleFunction(file, name, args) {
  const abs = resolveMathModulePath(file);
  const mod = loadMathModule(abs);
  const fn = mod.exports?.[name];
  if (!fn || typeof fn.call !== 'function') throw new Error(`.math 未导出函数：${name}`);
  try { mod.touch?.(); } catch { /* ignore */ }
  return fn.call(Array.isArray(args) ? args : []);
}

/* ---------------------------- 交互式会话（REPL） ---------------------------- */

const mathSessions = new Map();

/** 创建一个可跨多次调用复用作用域的 .math 交互会话 */
export function createMathSession(meta = {}) {
  const id = `ms_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  const session = {
    id,
    conversationId: String(meta.conversationId || ''),
    widgetId: String(meta.widgetId || ''),
    title: String(meta.title || '.math 交互区'),
    createdAt: Date.now(),
    updatedAt: Date.now(),
    history: [],
    scope: createMathScope(),
    numericNames: new Set(),
    symbolicValues: {},
    funcs: new Map(),
    localDefs: new Set(),
    localDefMap: new Map(),
    importedFiles: new Set(),
  };
  mathSessions.set(id, session);
  return session;
}

export function getMathSession(id) {
  return mathSessions.get(String(id || '')) || null;
}

export function deleteMathSession(id) {
  return mathSessions.delete(String(id || ''));
}

export function listMathSessions(conversationId = '') {
  return [...mathSessions.values()]
    .filter((s) => !conversationId || String(s.conversationId) === String(conversationId))
    .map(publicMathSession);
}

/** 清空变量与函数，但保留会话本身 */
export function resetMathSession(session) {
  if (!session) return null;
  session.scope = createMathScope();
  session.numericNames = new Set();
  session.symbolicValues = {};
  session.funcs = new Map();
  session.localDefs = new Set();
  session.localDefMap = new Map();
  session.importedFiles = new Set();
  session.updatedAt = Date.now();
  return session;
}

/** 会话的变量快照，供界面展示 */
export function publicMathSession(session) {
  if (!session) return null;
  const variables = {};
  for (const name of session.numericNames || []) {
    if (typeof session.scope?.[name] === 'number') variables[name] = session.scope[name];
  }
  return {
    id: session.id,
    title: session.title,
    conversationId: session.conversationId,
    widgetId: session.widgetId,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
    variables,
    history: (session.history || []).slice(-80),
  };
}

/** 在会话中执行一段 .math 代码，保留变量与函数 */
export function evalMathSession(id, source, options = {}) {
  const session = getMathSession(id);
  if (!session) throw new Error(`.math 交互区不存在或已过期：${id}`);
  const code = String(source || '').trim();
  if (!code) throw new Error('请输入要执行的 .math 代码');
  try {
    const res = runMathScript(code, { ...options, session, filename: '<session>' });
    session.updatedAt = Date.now();
    session.history.push({ code, output: res.output, error: null, at: Date.now() });
    if (session.history.length > 200) session.history.shift();
    return res;
  } catch (e) {
    session.updatedAt = Date.now();
    session.history.push({ code, output: '', error: e?.message || String(e), at: Date.now() });
    if (session.history.length > 200) session.history.shift();
    throw e;
  }
}

/** 执行 .math 脚本，返回 { output, lastTex, lastLabel, variables, count, exports } */
export function runMathScript(source, options = {}) {
  const rawTimeout = Number(options.timeoutMs);
  const timeoutMs = Number.isFinite(rawTimeout) && rawTimeout > 0
    ? Math.min(600000, Math.max(500, rawTimeout))
    : MAX_MS;
  const filename = String(options.filename || '');
  const silent = Boolean(options.silent);
  const importStack = options.importStack instanceof Set ? new Set(options.importStack) : new Set();
  if (filename && !String(filename).startsWith('<')) importStack.add(path.resolve(filename));
  const session = options.session && typeof options.session === 'object' ? options.session : null;
  let scope = session && session.scope ? session.scope : createMathScope();
  if (typeof scope.point !== 'function') scope.point = (x, y) => [Number(x), Number(y)];
  if (typeof scope.linspace !== 'function') {
    scope.linspace = (a, b, n = 11) => {
      const start = Number(a);
      const end = Number(b);
      const count = Math.max(2, Math.min(MAX_LOOP, Math.floor(Number(n) || 11)));
      return Array.from({ length: count }, (_, i) => start + ((end - start) * i) / (count - 1));
    };
  }
  if (typeof scope.sample !== 'function') {
    scope.sample = (expr, a, b, n = 50, variable = 'x') => {
      const start = Number(a);
      const end = Number(b);
      const count = Math.max(2, Math.min(5000, Math.floor(Number(n) || 50)));
      const name = String(variable || 'x');
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new Error(`sample 的自变量名不合法：${variable}`);
      const src = String(expr || '').trim().replace(/^\s*y\s*=\s*/i, '');
      if (!src) throw new Error('sample 需要表达式，例如 sample("sin(x)", -3, 3, 50)');
      const points = [];
      for (let i = 0; i < count; i++) {
        const xv = start + ((end - start) * i) / (count - 1);
        let yv;
        try { yv = evaluateInScope(src, { ...scope, [name]: xv }); } catch { continue; }
        if (typeof yv === 'number' && Number.isFinite(yv)) points.push([xv, yv]);
      }
      return points;
    };
    scope.points = scope.sample;
  }
  let numericNames = session && session.numericNames instanceof Set ? session.numericNames : new Set();
  let symbolicValues = session && session.symbolicValues && typeof session.symbolicValues === 'object'
    ? session.symbolicValues
    : {};
  const funcs = session && session.funcs instanceof Map ? session.funcs : new Map();
  const localDefs = session && session.localDefs instanceof Set ? session.localDefs : new Set();
  const localDefMap = session && session.localDefMap instanceof Map ? session.localDefMap : new Map();
  const importedFiles = session && session.importedFiles instanceof Set ? session.importedFiles : new Set();
  let lastValue;
  const output = [];
  const overflow = [];
  let overflowDropped = 0;
  let quiet = 0;
  let lastTex = '';
  let lastLabel = '';
  let steps = 0;
  let startedAt = Date.now();

  const emit = (lineNo, text, explicit = false) => {
    if (silent) return;
    // 循环体内不逐条输出：只保留显式 print，避免 1 万次迭代刷出 1 万行
    if (quiet > 0 && !explicit) return;
    const line = `L${lineNo}: ${text}`;
    if (output.length < MAX_OUTPUT) {
      output.push(line);
      return;
    }
    if (overflow.length < MAX_SPILL_LINES) overflow.push(line);
    else overflowDropped += 1;
  };

  const countStep = (line) => {
    steps += 1;
    if (steps > MAX_STEPS) throw new Error(`第 ${line} 行：执行步骤过多（超过 ${MAX_STEPS} 步）`);
    if (Date.now() - startedAt > timeoutMs) {
      const sec = Math.round(timeoutMs / 100) / 10;
      throw new Error(`执行超时（超过 ${sec} 秒），请减少循环次数、提高 timeout，或改写为向量化表达式`);
    }
  };

  const fail = (line, label, e) => {
    const msg = e?.message || String(e);
    return new Error(`第 ${line} 行「${String(label).trim()}」：${msg}`);
  };

  const evalCondition = (cond, line, label) => {
    const src = String(cond)
      .replace(/&&/g, ' and ')
      .replace(/\|\|/g, ' or ')
      .replace(/(^|[^!])!(?!=)/g, '$1 not ');
    try {
      return evaluateInScope(src, scope) !== 0;
    } catch (e) {
      throw fail(line, label, e);
    }
  };

  const executeSimple = (statement, lineNo) => {
    const printed = /^(?:print|show|display)\s*\(([\s\S]*)\)$/.exec(statement);
    if (printed) {
      const args = splitTopLevel(printed[1], ',').map((s) => s.trim()).filter(Boolean);
      const hasText = args.some((a) => /^(['"])[\s\S]*\1$/.test(a));
      const parts = args.map((a) => {
        const quoted = /^(['"])([\s\S]*)\1$/.exec(a);
        if (quoted) return quoted[2];
        const value = evaluateValueInScope(a, scope);
        if (!hasText && /^[A-Za-z_][A-Za-z0-9_]*$/.test(a)) return `${a} = ${formatValue(value)}`;
        return formatValue(value);
      });
      emit(lineNo, parts.join(hasText ? ' ' : ', '), true);
      return;
    }

    // 数组元素赋值：pts[i] = point(...)，值可以是标量或点数组（mathjs 只接受标量，这里自行处理）
    const indexed = /^([A-Za-z_][A-Za-z0-9_]*)\s*\[([\s\S]+?)\]\s*=(?!=)\s*([\s\S]+)$/.exec(statement);
    if (indexed) {
      const arrName = indexed[1];
      let arr = scope[arrName];
      if (mathEngine.isMatrix(arr)) arr = arr.toArray();
      if (!Array.isArray(arr)) throw new Error(`${arrName} 不是数组，无法按下标赋值`);
      const rawIdx = Number(evaluateInScope(indexed[2].trim(), scope));
      const idx = Math.trunc(rawIdx);
      if (!Number.isInteger(idx) || idx < 1) throw new Error(`数组下标从 1 开始且必须是整数：${indexed[2].trim()}`);
      const value = evaluateValueInScope(indexed[3].trim(), scope);
      arr[idx - 1] = value;
      scope[arrName] = arr;
      lastValue = value;
      emit(lineNo, `${arrName}[${idx}] = ${formatValue(value)}`);
      return;
    }

    const assign = /^([A-Za-z_][A-Za-z0-9_]*)\s*=(?!=)\s*([\s\S]+)$/.exec(statement);
    const target = assign ? assign[1] : '';
    const rhs = assign ? assign[2].trim() : statement;
    const call = parseCall(rhs);

    if (call && SYMBOLIC_COMMANDS.has(call.name)) {
      const opts = symbolicArgs(call);
      const variable = opts.variable || 'x';
      const numericSubs = numericSubstitutions(scope, numericNames, variable);
      const subs = { ...numericSubs, ...symbolicValues };
      if (opts.operation === 'substitute') {
        const key = Object.keys(opts.substitutions)[0];
        opts.substitutions = { [key]: applySubstitutions(opts.substitutions[key], numericSubs) };
      }
      opts.expression = applySubstitutions(opts.expression, subs);
      const res = symbolicCompute(opts);
      lastTex = res.tex;
      lastLabel = res.label;
      lastValue = res.result;
      if (target) {
        if (res.operation === 'solve') throw new Error('solve 的结果不能赋值给变量');
        symbolicValues[target] = res.result;
        emit(lineNo, `${target} = ${res.result}`);
      } else {
        emit(lineNo, `${res.label}：${res.result}`);
      }
      return;
    }

    // 函数定义交给 mathjs：f(x) = x^2 + 1
    const fn = /^([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]*)\)\s*=\s*([\s\S]+)$/.exec(statement);
    if (fn) {
      mathEngine.evaluate(statement, scope);
      lastValue = undefined;
      emit(lineNo, `定义函数 ${fn[1]}(${fn[2].trim()})`);
      return;
    }

    const value = evaluateValueInScope(statement, scope);
    lastValue = value;
    if (assign) {
      if (typeof value === 'number') numericNames.add(target);
      else numericNames.delete(target);
      delete symbolicValues[target];
      emit(lineNo, `${target} = ${formatValue(value)}`);
    } else {
      emit(lineNo, `${statement} = ${formatValue(value)}`);
    }
  };

  const parseFor = (header, line) => {
    let m = /^for\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.+?)\s+to\s+(.+?)(?:\s+step\s+(.+))?$/i.exec(header);
    if (!m) {
      m = /^for\s+([A-Za-z_][A-Za-z0-9_]*)\s+in\s+(.+?)\s*\.\.\s*(.+?)(?:\s+step\s+(.+))?$/i.exec(header);
    }
    if (!m) throw new Error(`第 ${line} 行：for 用法为 for i = 1 to 5 或 for i in 1..5，可加 step 2`);
    return { name: m[1], start: m[2].trim(), end: m[3].trim(), step: (m[4] || '1').trim() };
  };

  const runLoopBody = (body) => {
    quiet += 1;
    try {
      executeNodes(body);
      return 'next';
    } catch (e) {
      if (e === BREAK) return 'break';
      if (e === CONTINUE) return 'continue';
      throw e;
    } finally {
      quiet -= 1;
    }
  };

  const executeNodes = (nodes) => {
    for (const node of nodes) {
      countStep(node.line);
      if (node.type === 'import') {
        executeImport(node);
        continue;
      }
      if (node.type === 'def') {
        const def = {
          name: node.name,
          params: node.params,
          body: node.body,
          exported: node.exported,
          scope,
        };
        funcs.set(node.name, def);
        localDefs.add(node.name);
        localDefMap.set(node.name, def);
        scope[node.name] = (...args) => callDef(def, args);
        emit(node.line, `定义函数 ${node.name}(${node.params.join(', ')})`);
        continue;
      }
      if (node.type === 'return') {
        lastValue = node.expr ? evaluateValueInScope(node.expr, scope) : lastValue;
        throw RETURN;
      }
      if (node.type === 'stmt') {
        try {
          executeSimple(node.text, node.line);
        } catch (e) {
          throw fail(node.line, node.text, e);
        }
        continue;
      }
      if (node.type === 'break') throw BREAK;
      if (node.type === 'continue') throw CONTINUE;

      if (node.type === 'if') {
        if (evalCondition(node.cond, node.line, `if ${node.cond}`)) {
          executeNodes(node.then);
        } else if (node.else) {
          executeNodes(node.else);
        }
        continue;
      }

      if (node.type === 'while') {
        let iterations = 0;
        while (evalCondition(node.header, node.line, `while ${node.header}`)) {
          iterations += 1;
          countStep(node.line);
          if (iterations > MAX_LOOP) throw new Error(`第 ${node.line} 行：while 循环超过 ${MAX_LOOP} 次，请减少次数或改写为向量化表达式`);
          const action = runLoopBody(node.body);
          if (action === 'break') break;
        }
        continue;
      }

      if (node.type === 'for') {
        const spec = parseFor(node.header, node.line);
        let start;
        let end;
        let stepValue;
        try {
          start = evaluateInScope(spec.start, scope);
          end = evaluateInScope(spec.end, scope);
          stepValue = evaluateInScope(spec.step, scope);
        } catch (e) {
          throw fail(node.line, node.header, e);
        }
        if (![start, end, stepValue].every((v) => Number.isFinite(v))) {
          throw new Error(`第 ${node.line} 行：for 的起止值或步长不是有效数字`);
        }
        if (stepValue === 0) throw new Error(`第 ${node.line} 行：for 的步长不能为 0`);
        const total = Math.floor(Math.abs((end - start) / stepValue)) + 1;
        if (total > MAX_LOOP) throw new Error(`第 ${node.line} 行：for 循环超过 ${MAX_LOOP} 次，请减少次数或改写为向量化表达式`);

        // 多次循环优先走原生 JIT，失败时回退到逐条解释
        const jitAssigned = total > 1
          ? tryJitForLoop(node, spec, start, end, stepValue, scope)
          : null;
        if (jitAssigned) {
          numericNames.add(spec.name);
          delete symbolicValues[spec.name];
          for (const name of jitAssigned) {
            numericNames.add(name);
            delete symbolicValues[name];
          }
          countStep(node.line);
          continue;
        }

        numericNames.add(spec.name);
        delete symbolicValues[spec.name];
        for (let v = start; stepValue > 0 ? v <= end : v >= end; v += stepValue) {
          scope[spec.name] = v;
          const action = runLoopBody(node.body);
          if (action === 'break') break;
        }
        continue;
      }
    }
  };

  const executeImport = (node) => {
    const abs = resolveMathImport(node.spec, filename);
    importedFiles.add(abs);
    const mod = loadMathModule(abs, importStack);
    for (const [name, fn] of Object.entries(mod.exports || {})) {
      funcs.set(name, fn);
      scope[name] = (...args) => fn.call(args);
    }
  };

  const callDef = (def, args) => {
    const child = { ...(def.scope || scope) };
    for (let i = 0; i < def.params.length; i++) {
      const raw = String(def.params[i] || '').trim();
      if (!raw) continue;
      const m = /^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*([\s\S]+)$/.exec(raw);
      const name = m ? m[1] : raw;
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
        throw new Error(`函数 ${def.name} 的参数不合法：${raw}`);
      }
      if (args[i] !== undefined) child[name] = args[i];
      else if (m) child[name] = evaluateInScope(m[2], def.scope || scope);
      else child[name] = 0;
    }
    const saved = { scope, numericNames, symbolicValues, quiet, lastValue };
    scope = child;
    numericNames = new Set(Object.keys(child).filter((k) => typeof child[k] === 'number'));
    symbolicValues = {};
    quiet += 1;
    lastValue = undefined;
    try {
      executeNodes(def.body);
      return lastValue;
    } catch (e) {
      if (e === RETURN) return lastValue;
      throw e;
    } finally {
      scope = saved.scope;
      numericNames = saved.numericNames;
      symbolicValues = saved.symbolicValues;
      quiet = saved.quiet;
      lastValue = saved.lastValue;
    }
  };

  const cleaned = String(source ?? '')
    .split(/\r?\n/)
    .map(stripComment)
    .join('\n');
  const tokens = tokenizeScript(cleaned);
  const { nodes } = parseNodes(tokens, 0, false);

  try {
    executeNodes(nodes);
  } catch (e) {
    if (e === BREAK) throw new Error('break 只能用在 for / while 循环内');
    if (e === CONTINUE) throw new Error('continue 只能用在 for / while 循环内');
    if (e === RETURN) throw new Error('return 只能用在 def 函数内');
    throw e;
  }

  // 输出超过上限时不再直接报错：其余内容写入 workspace/math_output/，返回路径供 fs_read 查看
  if (overflow.length || overflowDropped) {
    try {
      const dir = path.join(PATHS.workspace, 'math_output');
      fs.mkdirSync(dir, { recursive: true });
      const name = `math_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.txt`;
      const body = overflow.join('\n')
        + (overflowDropped ? `\n…（另有 ${overflowDropped} 行超出记录上限被省略）` : '');
      fs.writeFileSync(path.join(dir, name), body, 'utf8');
      output.push(`…（输出超过 ${MAX_OUTPUT} 行，其余 ${overflow.length + overflowDropped} 行已写入 workspace/math_output/${name}，可用 fs_read 查看）`);    } catch (e) {
      output.push(`…（输出超过 ${MAX_OUTPUT} 行，写入临时文件失败：${e?.message || e}）`);
    }
  }

  if (!output.length && !silent) throw new Error('脚本没有任何输出（可加 print 或表达式）');

  const variables = {};
  for (const name of numericNames) {
    if (typeof scope[name] === 'number') variables[name] = scope[name];
  }

  const exports = {};
  const hasExplicitExports = [...localDefMap.values()].some((def) => def.exported);
  for (const name of localDefs) {
    const def = localDefMap.get(name);
    if (!def) continue;
    if (!def.exported && hasExplicitExports) continue;
    exports[name] = { name, call: (args) => callDef(def, Array.isArray(args) ? args : []) };
  }

  return {
    output: output.join('\n'), lastTex, lastLabel, variables, count: steps, exports, imports: [...importedFiles],
    // 模块缓存后再次调用导出函数时，重置本次调用的超时与步数预算
    touch: () => { startedAt = Date.now(); steps = 0; },
  };
}
