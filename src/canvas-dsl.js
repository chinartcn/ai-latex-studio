/* 画布 DSL：在 JavaScript 基础上增加 def / import 语法。
   - def name(参数) { ... }  -> function name(参数) { ... }
   - import "other.canvas"   -> 递归读入并内联（只允许 workspace 内的 .canvas 文件）
   其余控制流、计算、对象/数组字面量直接沿用 JavaScript。 */

const DEF_RE = /(^|[;{}])([ \t]*)(?:export[ \t]+)?def[ \t]+([A-Za-z_$][\w$]*)[ \t]*\(/gm;

const IMPORT_RE = /^[ \t]*import[ \t]+(?:[A-Za-z_$][\w$]*[ \t]+from[ \t]+)?(['"])([^'"]+)\1[ \t]*;?[ \t]*$/gm;

const MAX_DEPTH = 8;
const MAX_TOTAL_CHARS = 200000;

/**
 * 把画布 DSL 编译为可执行 JS。
 * @param {string} source
 * @param {{
 *   filename?: string,
 *   resolveImport?: (spec: string, fromFile: string) => string,
 *   readFile?: (file: string) => string,
 *   state?: { total: number, depth: number, seen: Set<string> },
 * }} options
 */
export function compileCanvasDsl(source, options = {}) {
  const {
    filename = '<canvas>',
    resolveImport,
    readFile,
    importMath,
    state = { total: 0, depth: 0, seen: new Set() },
  } = options;

  const src = String(source ?? '');
  state.total += src.length;
  if (state.total > MAX_TOTAL_CHARS) {
    throw new Error(`canvas 代码过长（import 展开后最多 ${MAX_TOTAL_CHARS} 字符）`);
  }
  if (state.depth > MAX_DEPTH) throw new Error(`canvas import 嵌套过深（最多 ${MAX_DEPTH} 层）`);

  let out = src.replace(IMPORT_RE, (_line, _quote, spec) => {
    if (/\.math$/i.test(spec)) {
      if (typeof importMath !== 'function') throw new Error(`当前上下文不支持 import .math：${spec}`);
      const mod = importMath(spec, filename);
      const key = mod?.file || spec;
      if (state.seen.has(key)) return `\n// [canvas] 已导入：${spec}\n`;
      state.seen.add(key);
      return `\n/* ==== import ${spec} ==== */\n${mod.code || ''}\n/* ==== end ${spec} ==== */\n`;
    }
    if (typeof resolveImport !== 'function' || typeof readFile !== 'function') {
      throw new Error(`当前上下文不支持 import：${spec}`);
    }
    const file = resolveImport(spec, filename);
    if (state.seen.has(file)) return `\n// [canvas] 已导入：${spec}\n`;
    state.seen.add(file);
    const text = readFile(file);
    let nested;
    state.depth += 1;
    try {
      nested = compileCanvasDsl(text, { ...options, filename: file, state });
    } finally {
      state.depth -= 1;
    }
    return `\n/* ==== import ${spec} ==== */\n${nested}\n/* ==== end ${spec} ==== */\n`;
  });

  out = out.replace(DEF_RE, (_m, lead, indent, name) => `${lead}${indent}function ${name}(`);
  return out;
}
