import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { PATHS, getSettings } from './config.js';

const require = createRequire(import.meta.url);

/* ------------------------------------------------------------------ */
/* 1. 消息块解析：围栏代码块 / 行内代码 / $$...$$ / \[...\] / \(...\)
   行内代码优先级高于公式，避免解释文字里的 `$$` 被误当成公式起始。 */
/* ------------------------------------------------------------------ */

const BLOCK_RE = /```([ \t]*)([a-zA-Z0-9_+-]*)[ \t]*\r?\n([\s\S]*?)```|(`+)([^\n]*?)\4|\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)/g;
const LATEX_LANGS = new Set(['latex', 'tex', 'tikz', 'neuralnetwork', 'nn']);

/** 判断围栏内容是否真的是一个 SVG 文档（允许 XML 声明、注释、DOCTYPE 在根元素之前） */
export function isSvgDocument(src) {
  const s = String(src || '')
    .replace(/<\?xml[\s\S]*?\?>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<!DOCTYPE[\s\S]*?>/gi, '')
    .trim();
  return /^<svg[\s>]/i.test(s);
}

export function parseBlocks(content) {
  const text = String(content ?? '');
  const blocks = [];
  let last = 0;
  BLOCK_RE.lastIndex = 0;
  let m;
  while ((m = BLOCK_RE.exec(text)) !== null) {
    // 行内代码只做「保护」：不切块、不推进 last，让它连同前后文字一起交给 Showdown
    if (m[5] !== undefined) continue;
    if (m.index > last) blocks.push({ type: 'text', text: text.slice(last, m.index) });
    if (m[3] !== undefined) {
      const lang = (m[2] || '').toLowerCase();
      if (LATEX_LANGS.has(lang)) {
        blocks.push({ type: 'latex', tex: m[3].trim(), lang });
      } else if (lang === 'svg') {
        const svg = m[3].trim();
        // 模型有时会把 HTML/CSS 片段写成 ```svg；这里明确识别并降级为源码，避免出现破图
        if (isSvgDocument(svg)) {
          blocks.push({ type: 'svg', svg, lang });
        } else {
          blocks.push({
            type: 'svg-error',
            svg,
            lang,
            reason: '这段内容不是有效的 SVG：缺少 <svg ...> 根元素，可能是 HTML/CSS 片段。',
          });
        }
      } else {
        blocks.push({ type: 'code', code: m[3].replace(/\n$/, ''), lang: m[2] || '' });
      }
    } else {
      const display = m[6] !== undefined || m[7] !== undefined;
      const tex = (m[6] ?? m[7] ?? m[8] ?? '').trim();
      blocks.push({ type: 'math', tex, display });
    }
    last = BLOCK_RE.lastIndex;
  }
  if (last < text.length) blocks.push({ type: 'text', text: text.slice(last) });
  return blocks;
}

/* ------------------------------------------------------------------ */
/* 2. TeX 工具链探测                                                    */
/* ------------------------------------------------------------------ */

function which(cmd) {
  const npmBin = `${path.sep}node_modules${path.sep}.bin`;
  const dirs = (process.env.PATH || '').split(path.delimiter)
    // npm start 会把 node_modules/.bin 放在 PATH 最前面；
    // 这里必须跳过 node-tectonic 自带的 tectonic shim，否则会盖住系统的 tectonic。
    .filter((d) => !d.endsWith(npmBin) && !d.endsWith(`${npmBin}${path.sep}`));
  for (const d of dirs) {
    const p = path.join(d, cmd);
    try {
      fs.accessSync(p, fs.constants.X_OK);
      return p;
    } catch { /* next */ }
  }
  return null;
}

function binVersion(cmd) {
  try {
    return execFileSync(cmd, ['--version'], { encoding: 'utf8', timeout: 3000 }).trim().split('\n')[0] || null;
  } catch {
    return null;
  }
}

// node-tectonic 是 npm 内置的 TeX 引擎（原生二进制随 optionalDependencies 安装），
// 不依赖系统 TeX Live；首次编译按需下载宏包并缓存。
let tectonicModule;
let tectonicError = '';
function getTectonic() {
  if (tectonicModule !== undefined) return tectonicModule;
  tectonicModule = null;
  tectonicError = '';
  try {
    const mod = require('node-tectonic');
    if (mod.binaryPath() && fs.existsSync(mod.binaryPath())) {
      tectonicModule = mod;
    } else {
      tectonicError = 'node-tectonic 平台二进制文件不存在';
    }
  } catch (e) {
    // 常见原因：平台包（node-tectonic-<os>-<arch>）作为 optionalDependency 被跳过
    tectonicError = e?.message || String(e);
  }
  return tectonicModule;
}

let toolchain = null;

export function detectToolchain(force = false) {
  if (toolchain && !force) return toolchain;
  if (force) { tectonicModule = undefined; tectonicError = ''; }
  const tectonic = getTectonic();
  const sysTectonic = which('tectonic');
  if (which('latex') && which('dvisvgm')) {
    toolchain = { mode: 'dvi', tex: 'latex', conv: 'dvisvgm', ready: true };
  } else if (which('pdflatex') && which('pdftocairo')) {
    toolchain = { mode: 'pdf', tex: 'pdflatex', conv: 'pdftocairo', ready: true };
  } else if (which('pdflatex') && which('pdf2svg')) {
    toolchain = { mode: 'pdf', tex: 'pdflatex', conv: 'pdf2svg', ready: true };
  } else if (sysTectonic && which('pdftocairo')) {
    toolchain = { mode: 'pdf', tex: 'tectonic', texPath: sysTectonic, conv: 'pdftocairo', ready: true, engine: 'tectonic', version: binVersion(sysTectonic) };
  } else if (sysTectonic && which('pdf2svg')) {
    toolchain = { mode: 'pdf', tex: 'tectonic', texPath: sysTectonic, conv: 'pdf2svg', ready: true, engine: 'tectonic', version: binVersion(sysTectonic) };
  } else if (tectonic && which('pdftocairo')) {
    toolchain = { mode: 'pdf', tex: 'tectonic', conv: 'pdftocairo', ready: true, engine: 'node-tectonic', version: tectonic.tectonicVersion };
  } else if (tectonic && which('pdf2svg')) {
    toolchain = { mode: 'pdf', tex: 'tectonic', conv: 'pdf2svg', ready: true, engine: 'node-tectonic', version: tectonic.tectonicVersion };
  } else {
    toolchain = { mode: null, tex: null, conv: null, ready: false, reason: tectonicError || null };
  }
  return toolchain;
}

/* ------------------------------------------------------------------ */
/* 3. 片段 -> SVG 编译                                                  */
/* ------------------------------------------------------------------ */

const DRAW_RE = /\\begin\s*\{(?:tikzpicture|neuralnetwork|axis|semilogxaxis|loglogaxis|circuitikz|forest|graph|tikzcd|pgfplots)\}|\\documentclass|\\inputlayer|\\hiddenlayer|\\outputlayer|\\linklayers|\\usetikzlibrary|\\(?:draw|node|path|fill|filldraw|tikz)\b/;

export function needsTeX(src) {
  return DRAW_RE.test(src);
}

/* ------------------------- 文档结构识别与修复 ------------------------- */

const DOC_CLASS_RE = /^[ \t]*\\documentclass\b/m;
const BEGIN_DOC_RE = /\\begin\s*\{document\}/;
const END_DOC_RE = /\\end\s*\{document\}/;
const TIKZ_LIBS = [
  'arrows.meta', 'arrows', 'positioning',
  'shapes', 'shapes.geometric', 'shapes.misc', 'shapes.symbols', 'shapes.arrows', 'shapes.callouts', 'shapes.multipart',
  'calc', 'fit', 'backgrounds', 'chains', 'matrix', 'patterns', 'intersections',
  'decorations.pathreplacing', 'decorations.pathmorphing', 'decorations.markings', 'decorations.text',
  'quotes', 'angles', 'through', 'bending',
  'automata', 'trees', 'mindmap', 'er',
  'graphs', 'graphs.standard',
  'plotmarks', 'shadings', 'fadings', 'perspective', 'spy', 'turtle', 'knots', 'hobby',
  'lindenmayersystems', 'calendar', 'folding',
].join(',');

const EXTRA_TEX_PACKAGES = ['circuitikz', 'forest', 'tikz-cd'];

function usesExtraPackage(src, pkg) {
  if (pkg === 'circuitikz') return /\\begin\s*\{circuitikz\}/.test(src);
  if (pkg === 'forest') return /\\begin\s*\{forest\}/.test(src);
  if (pkg === 'tikz-cd') return /\\begin\s*\{tikzcd\}/.test(src);
  return false;
}

const TIKZ_USE_RE = /\\begin\s*\{(?:tikzpicture|axis|semilogxaxis|loglogaxis|circuitikz|forest|graph|tikzcd)\}|\\tikz\b|\\draw\b|\\node\b|\\path\b|\\fill\b|\\filldraw\b/;
const PGF_USE_RE = /\\begin\s*\{(?:axis|semilogxaxis|loglogaxis)\}|\\addplot\b/;
const NN_USE_RE = /\\begin\s*\{neuralnetwork\}|\\inputlayer\b|\\hiddenlayer\b|\\outputlayer\b|\\linklayers\b/;
const MATH_USE_RE = /\\begin\s*\{(?:equation|align|gather|multline|split|cases|matrix|pmatrix|bmatrix|vmatrix|Vmatrix)\}|\\(?:frac|sqrt|sum|prod|int|lim|mathbb|mathcal|boldsymbol|operatorname|text)\b/;
const COLOR_USE_RE = /\\(?:textcolor|colorbox|color)\b/;

function hasPackage(src, name) {
  return new RegExp(`\\\\usepackage\\s*(?:\\[[^\\]]*\\])?\\s*\\{[^}]*\\b${name}\\b`).test(src);
}

/** 为完整文档补齐内容实际用到、但用户忘了加载的宏包 */
function ensureDocumentPackages(src) {
  const inject = [];
  if (TIKZ_USE_RE.test(src)) {
    if (!hasPackage(src, 'tikz')) inject.push('\\usepackage{tikz}');
    const missing = TIKZ_LIBS.split(',').filter((lib) => !src.includes(lib));
    if (missing.length) inject.push(`\\usetikzlibrary{${missing.join(',')}}`);
  }
  for (const pkg of EXTRA_TEX_PACKAGES) {
    if (usesExtraPackage(src, pkg) && !hasPackage(src, pkg)) inject.push(`\\usepackage{${pkg}}`);
  }
  if (PGF_USE_RE.test(src) && !hasPackage(src, 'pgfplots')) {
    inject.push('\\usepackage{pgfplots}\n\\pgfplotsset{compat=1.18}');
  }
  if (NN_USE_RE.test(src) && !hasPackage(src, 'neuralnetwork')) {
    inject.push('\\usepackage{neuralnetwork}');
  }
  if (MATH_USE_RE.test(src) && !hasPackage(src, 'amsmath') && !hasPackage(src, 'mathtools')) {
    inject.push('\\usepackage{amsmath,amssymb}');
  }
  if (COLOR_USE_RE.test(src) && !hasPackage(src, 'xcolor') && !hasPackage(src, 'color')) {
    inject.push('\\usepackage{xcolor}');
  }
  if (!inject.length) return src;

  const m = BEGIN_DOC_RE.exec(src);
  if (!m) return `${inject.join('\n')}\n${src}`;
  const at = m.index;
  return `${src.slice(0, at)}${inject.join('\n')}\n${src.slice(at)}`;
}

/** 只有 \documentclass 没有 \begin{document} 时，把正文补成完整文档 */
const PREAMBLE_LINE_RE = /^[ \t]*\\(?:documentclass|usepackage|RequirePackage|PassOptionsToPackage|NeedsTeXFormat|ProvidesClass|ProvidesPackage|LoadClass|usetikzlibrary|pgfplotsset|tikzset|pgfkeys|newcommand|renewcommand|providecommand|DeclareMathOperator|DeclarePairedDelimiter|def|gdef|edef|xdef|let|setlength|addtolength|setcounter|linespread|geometry|title|author|date|affil|email|institute)\b/;

/** 把同一行开头的 \documentclass / \usepackage 等剥离出来，剩下的当作正文 */
function splitPreambleLine(line) {
  let rest = String(line);
  const head = [];
  for (;;) {
    const m = /^\s*(\\(?:documentclass|usepackage|RequirePackage)\s*(?:\[[^\]]*\])?\s*\{[^}]*\}|\\usetikzlibrary\s*\{[^}]*\}|\\pgfplotsset\s*\{[^}]*\})/.exec(rest);
    if (!m) break;
    head.push(m[1].trim());
    rest = rest.slice(m[0].length);
  }
  return { head: head.join('\n'), tail: rest.trim() };
}

function promoteIncompleteDocument(src) {
  const lines = String(src).split(/\r?\n/);
  const pre = [];
  const body = [];
  let inPre = true;
  for (const line of lines) {
    if (inPre) {
      const t = line.trim();
      if (!t || t.startsWith('%')) { pre.push(line); continue; }
      if (PREAMBLE_LINE_RE.test(line)) {
        const { head, tail } = splitPreambleLine(line);
        if (head) pre.push(head);
        else pre.push(line);
        if (tail) {
          inPre = false;
          body.push(tail);
        }
        continue;
      }
      inPre = false;
    }
    body.push(line);
  }
  return `${pre.join('\n')}\n\\begin{document}\n${body.join('\n').trim()}\n\\end{document}\n`;
}

/** 片段里误带的 \documentclass / \usepackage / \begin{document} 去掉，交给自动导言 */
function stripFragmentPreamble(src) {
  return String(src)
    .replace(/\\documentclass\s*(?:\[[^\]]*\])?\s*\{[^}]*\}/g, '')
    .replace(/\\(?:usepackage|RequirePackage)\s*(?:\[[^\]]*\])?\s*\{[^}]*\}/g, '')
    .replace(/\\begin\s*\{document\}/g, '')
    .replace(/\\end\s*\{document\}/g, '')
    .trim();
}

const PGF_FUNCS = 'sqrt|ln|log|exp|sin|cos|tan|cot|sec|csc|asin|acos|atan|sinh|cosh|tanh|abs|min|max|floor|ceil|round|deg|rad';

/** 修正 \addplot 花括号内的常见 LaTeX 写法，pgfmath 只认函数名和 ^ */
function fixPgfExpr(expr, fixes) {
  let s = expr;
  s = s.replace(/\*\*/g, () => {
    fixes.add('`**` 改为 `^`');
    return '^';
  });
  s = s.replace(new RegExp(`\\\\(${PGF_FUNCS})\\s*\\{([^{}]*)\\}`, 'g'), (m, fn, inner) => {
    fixes.add(`\\${fn}{…} 改为 ${fn}(…)`);
    return `${fn}(${inner})`;
  });
  s = s.replace(new RegExp(`\\\\(${PGF_FUNCS})\\b(?=\\s*\\()`, 'g'), (m, fn) => {
    fixes.add(`\\${fn} 改为 ${fn}`);
    return fn;
  });
  s = s.replace(/\\pi\b/g, () => {
    fixes.add('\\pi 改为 pi');
    return 'pi';
  });
  s = s.replace(/\\(?:cdot|times)\b/g, () => {
    fixes.add('\\cdot / \\times 改为 *');
    return '*';
  });
  return s;
}

/** 逐个找到 \addplot(...){表达式}，只改表达式部分，避免误伤标题和图例 */
function fixPgfplotsExpressions(src) {
  const fixes = new Set();
  let out = '';
  let cursor = 0;
  const re = /\\addplot3?\b/g;
  let m;
  while ((m = re.exec(src))) {
    const lineStart = src.lastIndexOf('\n', m.index) + 1;
    const commented = /(^|[^\\])%/.test(src.slice(lineStart, m.index));
    if (commented) continue;
    let i = m.index + m[0].length;
    while (i < src.length && /\s/.test(src[i])) i += 1;
    if (src[i] === '[') {
      let depth = 0;
      for (; i < src.length; i += 1) {
        if (src[i] === '[') depth += 1;
        else if (src[i] === ']') {
          depth -= 1;
          if (!depth) { i += 1; break; }
        }
      }
      while (i < src.length && /\s/.test(src[i])) i += 1;
    }
    if (src[i] !== '{') continue;
    const start = i + 1;
    let depth = 0;
    for (; i < src.length; i += 1) {
      if (src[i] === '\\') { i += 1; continue; }
      if (src[i] === '{') depth += 1;
      else if (src[i] === '}') {
        depth -= 1;
        if (!depth) break;
      }
    }
    if (depth !== 0) continue;
    const end = i;
    out += src.slice(cursor, start) + fixPgfExpr(src.slice(start, end), fixes);
    cursor = end;
  }
  if (!fixes.size) return { src, fixes: [] };
  out += src.slice(cursor);
  return { src: out, fixes: [...fixes] };
}

/** 统一修复输入源码：补全文档、补宏包，或清理片段里的导言命令 */
export function prepareTexSource(raw) {
  let src = String(raw ?? '').trim();
  if (!src) return '';
  if (DOC_CLASS_RE.test(src)) {
    if (!BEGIN_DOC_RE.test(src)) src = promoteIncompleteDocument(src);
    src = ensureDocumentPackages(src);
    if (!END_DOC_RE.test(src)) src = `${src}\n\\end{document}\n`;
    return src;
  }
  return stripFragmentPreamble(src);
}

function loadPreamble() {
  try { return fs.readFileSync(PATHS.preamble, 'utf8'); } catch { return ''; }
}

function buildDocument(src, mode) {
  const cls = mode === 'dvi'
    ? '\\documentclass[dvisvgm,preview,border=6pt]{standalone}'
    : '\\documentclass[preview,border=6pt]{standalone}';
  return `${cls}
\\usepackage[utf8]{inputenc}
\\usepackage[T1]{fontenc}
\\usepackage{amsmath,amssymb,mathtools}
\\usepackage{xcolor}
\\usepackage{tikz}
\\usetikzlibrary{${TIKZ_LIBS}}
\\usepackage{pgfplots}
\\pgfplotsset{compat=1.18}
\\usepackage{neuralnetwork}
${EXTRA_TEX_PACKAGES.filter((pkg) => usesExtraPackage(src, pkg)).map((pkg) => `\\usepackage{${pkg}}`).join('\n')}
\\pagestyle{empty}
${loadPreamble()}
\\begin{document}
${src}
\\end{document}
`;
}

function sanitizeSvg(svg) {
  return svg
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/\son[a-z]+\s*=\s*"[^"]*"/gi, '')
    .replace(/\son[a-z]+\s*=\s*'[^']*'/gi, '')
    .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '');
}

function run(cmd, args, opts = {}) {
  const settings = getSettings();
  return new Promise((resolve) => {
    let log = '';
    let p;
    try {
      p = spawn(cmd, args, {
        cwd: opts.cwd,
        env: {
          ...process.env,
          TEXINPUTS: `${PATHS.tex}:`,
          TEXMFOUTPUT: opts.cwd,
          openin_any: 'p',
          openout_any: 'p',
          SOURCE_DATE_EPOCH: '0',
          ...(opts.env || {}),
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (e) {
      resolve({ ok: false, log: String(e?.message || e) });
      return;
    }
    const timer = setTimeout(() => {
      try { p.kill('SIGKILL'); } catch { /* ignore */ }
      resolve({ ok: false, log: `${log}\n[超时] 编译超过 ${settings.TEX_TIMEOUT_MS}ms，已终止` });
    }, settings.TEX_TIMEOUT_MS);
    const push = (b) => { log += b.toString('utf8'); if (log.length > 16000) log = log.slice(-16000); };
    p.stdout.on('data', push);
    p.stderr.on('data', push);
    p.on('error', (e) => {
      clearTimeout(timer);
      resolve({ ok: false, log: `${log}\n${e.message}` });
    });
    p.on('close', (code, signal) => {
      clearTimeout(timer);
      const tail = code === 0 ? '' : `\n[进程退出: code=${code}${signal ? `, signal=${signal}` : ''}]`;
      resolve({ ok: code === 0, log: `${log}${tail}` });
    });
  });
}

// Tectonic 读取当前目录中的本地宏包（项目内置的 neuralnetwork.sty 等）
function copyLocalTexInputs(dest) {
  try {
    for (const name of fs.readdirSync(PATHS.tex)) {
      if (!name.endsWith('.sty')) continue;
      try { fs.copyFileSync(path.join(PATHS.tex, name), path.join(dest, name)); } catch { /* ignore */ }
    }
  } catch { /* tex/ 不存在时忽略 */ }
}

async function compileWithTectonic(cwd) {
  const tectonic = getTectonic();
  const settings = getSettings();
  if (!tectonic) return { ok: false, log: 'node-tectonic 不可用' };
  // npm 包内置 Tectonic 原生二进制，无需系统 TeX；未下载过的宏包会按需下载并缓存。
  const r = await tectonic.compile({
    texFile: path.join(cwd, 'main.tex'),
    outputDir: cwd,
    untrusted: settings.TEX_DISABLE_SHELL_ESCAPE,
    timeout: settings.TEX_TIMEOUT_MS,
    killSignal: 'SIGKILL',
    env: { ...process.env, XDG_CACHE_HOME: path.join(PATHS.cache, 'tex') },
  });
  let log = `${r.stdout || ''}${r.stderr || ''}`.trim();
  if (r.failure) log += `\n[${r.failure.code}] ${r.failure.message}`;
  if (log.length > 16000) log = log.slice(-16000);
  return { ok: r.success, log };
}

// 并发闸门：默认 2 个编译任务，可用 TEX_CONCURRENCY 调整
let running = 0;
const waiters = [];
async function acquire(limit) {
  if (running < limit) { running += 1; return; }
  await new Promise((r) => waiters.push(r));
  running += 1;
}
function release() {
  running -= 1;
  const next = waiters.shift();
  if (next) next();
}

// 同一段源码并发请求时只编译一次，其余请求复用同一个 Promise
const inflight = new Map();

function cacheFile(key) { return path.join(PATHS.cache, `${key}.json`); }

function readCache(key) {
  try { return JSON.parse(fs.readFileSync(cacheFile(key), 'utf8')); } catch { return null; }
}
function writeCache(key, value) {
  try {
    fs.mkdirSync(PATHS.cache, { recursive: true });
    const f = cacheFile(key);
    fs.writeFileSync(`${f}.tmp`, JSON.stringify(value), 'utf8');
    fs.renameSync(`${f}.tmp`, f);
  } catch { /* 缓存失败不影响主流程 */ }
}

/**
 * 把一段 LaTeX 片段编译为 SVG。
 * 返回 { kind:'svg', svg } | { kind:'unavailable', tex, reason } | { kind:'error', tex, error, log }
 */
export async function renderLatex(src, { force = false } = {}) {
  const settings = getSettings();
  src = prepareTexSource(src);
  const pgfFix = fixPgfplotsExpressions(src);
  src = pgfFix.src;
  const notes = pgfFix.fixes;
  if (!src) return { kind: 'text', tex: '' };
  if (src.length > settings.TEX_MAX_SOURCE) {
    return { kind: 'error', tex: src, error: `源码过长（${src.length} > ${settings.TEX_MAX_SOURCE} 字符）`, notes };
  }

  const tc = detectToolchain();
  const key = crypto.createHash('sha256')
    .update(`${tc.mode}|${tc.tex}|${tc.conv}|${loadPreamble()}|${src}`)
    .digest('hex');
  if (!force) {
    const hit = readCache(key);
    // 只复用成功结果；旧版本会把超时/网络错误也写进缓存，导致一直显示编译失败
    if (hit && hit.kind === 'svg') return hit;
  }

  if (!tc.ready) {
    const result = {
      kind: 'unavailable', tex: src, notes,
      reason: tc.reason
        ? `未检测到可用 TeX 引擎：${tc.reason}`
        : '未检测到可用 TeX 引擎（tectonic、node-tectonic 或系统 latex/pdflatex）。Termux 可运行 pkg install tectonic poppler；其他平台可安装 Tectonic 或 TeX Live 后重试。纯公式仍由 KaTeX 正常渲染。',
    };
    return result;
  }

  // 同样的源码正在编译时直接复用，避免重复起 TeX 进程
  if (!force && inflight.has(key)) return inflight.get(key);

  const job = (async () => {
    await acquire(settings.TEX_CONCURRENCY);
    let result;
    try {
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ailatex-'));
      try {
        const isFullDoc = /\\documentclass/.test(src);
        let texSource = isFullDoc ? src : buildDocument(src, tc.mode);
        const texFile = path.join(tmp, 'main.tex');
        fs.writeFileSync(texFile, texSource, 'utf8');

        const runEngine = async () => {
          if (tc.engine === 'node-tectonic') {
            copyLocalTexInputs(tmp);
            return compileWithTectonic(tmp);
          }
          if (tc.tex === 'tectonic') {
            // 系统/ Termux 安装的 tectonic（Android/Bionic 环境不能用 npm 的 glibc 二进制）
            copyLocalTexInputs(tmp);
            const tectonicArgs = [
              ...(settings.TEX_DISABLE_SHELL_ESCAPE ? ['--untrusted'] : []),
              '--outdir', tmp, 'main.tex',
            ];
            return run(tc.texPath || 'tectonic', tectonicArgs, {
              cwd: tmp,
              env: { XDG_CACHE_HOME: path.join(PATHS.cache, 'tex') },
            });
          }
          const shellArgs = settings.TEX_DISABLE_SHELL_ESCAPE ? ['-no-shell-escape'] : [];
          const common = [...shellArgs, '-interaction=nonstopmode', '-halt-on-error', `-output-directory=${tmp}`, 'main.tex'];
          return run(tc.tex, common, { cwd: tmp });
        };

        let c1 = await runEngine();

        // 常见误写：\usetikzlibrary{rounded corners} 把样式当库名。
        // 这类行会让整篇文档在导言区报 Missing \begin{document}，删掉该行后重试。
        for (let attempt = 0; attempt < 3 && !c1.ok; attempt += 1) {
          const m = /main\.tex:(\d+):/.exec(c1.log || '');
          if (!m) break;
          const lines = texSource.split('\n');
          const idx = Number(m[1]) - 1;
          if (!/\\usetikzlibrary\b/.test(lines[idx] || '')) break;
          lines.splice(idx, 1);
          texSource = lines.join('\n');
          fs.writeFileSync(texFile, texSource, 'utf8');
          c1 = await runEngine();
        }

        if (!c1.ok) {
          result = { kind: 'error', tex: src, error: 'LaTeX 编译失败', log: c1.log.slice(-6000), notes };
        } else {
          let c2;
          if (tc.mode === 'dvi') {
            c2 = await run('dvisvgm', ['--exact', '--zoom=-1', '--font-format=woff', '-o', 'out.svg', 'main.dvi'], { cwd: tmp });
          } else if (tc.conv === 'pdf2svg') {
            c2 = await run('pdf2svg', ['main.pdf', 'out.svg'], { cwd: tmp });
          } else {
            c2 = await run('pdftocairo', ['-svg', 'main.pdf', 'out.svg'], { cwd: tmp });
          }
          const svgPath = path.join(tmp, 'out.svg');
          if (!c2.ok || !fs.existsSync(svgPath)) {
            result = { kind: 'error', tex: src, error: 'SVG 转换失败', log: c2.log.slice(-6000), notes };
          } else {
            const raw = fs.readFileSync(svgPath, 'utf8');
            result = { kind: 'svg', svg: sanitizeSvg(raw), tex: src, notes };
          }
        }
      } finally {
        try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* ignore */ }
      }
    } finally {
      release();
    }
    // 只缓存成功结果，避免一次超时/网络失败被永久固化
    if (result.kind === 'svg') writeCache(key, result);
    return result;
  })();

  if (!force) inflight.set(key, job);
  try {
    return await job;
  } finally {
    if (!force) inflight.delete(key);
  }
}

/** 渲染整条消息，返回可直接套 DOM 的块数组 */
export async function renderMessage(content, opts = {}) {
  const blocks = parseBlocks(content);
  // 延迟模式：先返回文本/公式，图形交由前端逐个请求，避免整条消息等最慢的图
  if (opts.deferLatex) {
    return blocks.map((b) => {
      if (b.type !== 'latex') return b;
      if (needsTeX(b.tex)) return { ...b, render: { kind: 'pending' } };
      return { ...b, render: { kind: 'katex', tex: b.tex, display: true } };
    });
  }
  return Promise.all(blocks.map(async (b) => {
    if (b.type !== 'latex') return b;
    if (needsTeX(b.tex)) {
      const r = await renderLatex(b.tex, opts);
      return { ...b, render: r };
    }
    // 纯公式 / 普通 LaTeX 文本交给 KaTeX（display 模式）
    return { ...b, render: { kind: 'katex', tex: b.tex, display: true } };
  }));
}
