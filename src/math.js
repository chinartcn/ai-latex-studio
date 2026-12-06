/* 数学表达式求值：基于 mathjs，支持变量、常量、函数、隐式乘法和多语句赋值。
   供 math_eval 工具使用。 */

import { create, all } from 'mathjs';
import nerdamer from 'nerdamer';

const math = create(all, { number: 'number' });

// mathjs 默认没有的常用函数与小写别名
math.import({
  ln: (x) => math.log(x),
  sigmoid: (x) => 1 / (1 + math.exp(-x)),
  relu: (x) => Math.max(0, x),
  log1p: (x) => Math.log1p(x),
  expm1: (x) => Math.expm1(x),
  trunc: (x) => Math.trunc(x),
  cbrt: (x) => Math.cbrt(x),
  hypot: (...args) => Math.hypot(...args),
  deg: (x) => (x * 180) / Math.PI,
  rad: (x) => (x * Math.PI) / 180,
}, { override: true });

// 额外常量；与 mathjs 内置的 pi / e / tau / phi 并存
const CONSTANTS = {
  PI: Math.PI,
  E: Math.E,
  inf: Infinity,
};

function normalizeInput(input) {
  return String(input ?? '')
    .replace(/[×·]/g, '*')
    .replace(/\*\*/g, '^')
    .replace(/÷/g, '/')
    .replace(/−/g, '-')
    .replace(/π/g, 'pi');
}

function friendlyError(e) {
  const raw = String(e?.message || e);
  const first = raw.split('\n').find((line) => line.trim()) || raw;
  return first.replace(/^Error:\s*/, '').trim();
}

function toNumber(value) {
  if (typeof value === 'number') return value;
  if (math.isBigNumber(value) || math.isFraction(value)) return Number(value);
  if (math.isComplex(value)) throw new Error('结果是复数，目前只支持实数结果');
  if (Array.isArray(value) || math.isMatrix(value)) throw new Error('结果是矩阵或数组，目前只支持数值结果');
  if (math.isUnit(value)) throw new Error('结果带有单位，目前只支持纯数值');
  if (typeof value === 'boolean') return value ? 1 : 0;
  const n = Number(value);
  if (!Number.isNaN(n)) return n;
  throw new Error('结果不是有效数字');
}

function evalInScope(source, scope) {
  const src = normalizeInput(source).trim();
  if (!src) throw new Error('表达式为空');
  let value;
  try {
    value = math.evaluate(src, scope);
  } catch (e) {
    throw new Error(friendlyError(e));
  }
  const num = toNumber(value);
  if (Number.isNaN(num)) throw new Error('结果为 NaN');
  return num;
}

export function evaluateExpression(expression, variables = {}) {
  return evalInScope(expression, { ...CONSTANTS, ...variables });
}

/** 把 mathjs 结果转成普通 JS 值（数组/矩阵转数组），供 .math 返回点集等使用 */
function toPlainValue(value, depth = 0) {
  if (depth > 20) throw new Error('结果嵌套过深');
  if (math.isMatrix(value)) return value.toArray().map((v) => toPlainValue(v, depth + 1));
  if (Array.isArray(value)) return value.map((v) => toPlainValue(v, depth + 1));
  if (math.isBigNumber(value) || math.isFraction(value)) return Number(value);
  if (math.isComplex(value)) throw new Error('结果是复数，目前只支持实数结果');
  if (math.isUnit(value)) throw new Error('结果带有单位，目前只支持纯数值');
  if (value === undefined || value === null) return value;
  if (['number', 'string', 'boolean'].includes(typeof value)) return value;
  return value;
}

/** 与 evaluateInScope 类似，但允许数组/矩阵结果（不强制转数值） */
export function evaluateValueInScope(source, scope) {
  const src = normalizeInput(source).trim();
  if (!src) throw new Error('表达式为空');
  let value;
  try {
    value = math.evaluate(src, scope);
  } catch (e) {
    throw new Error(friendlyError(e));
  }
  return toPlainValue(value);
}

/** 预编译表达式，返回可重复调用的求值函数（适合采样绘制曲线） */
export function compileExpression(expression) {
  const src = normalizeInput(expression).trim();
  if (!src) throw new Error('表达式为空');
  let compiled;
  try {
    compiled = math.compile(src);
  } catch (e) {
    throw new Error(friendlyError(e));
  }
  return (variables = {}) => {
    let value;
    try {
      value = compiled.evaluate({ ...CONSTANTS, ...variables });
    } catch (e) {
      throw new Error(friendlyError(e));
    }
    const num = toNumber(value);
    if (Number.isNaN(num)) throw new Error('结果为 NaN');
    return num;
  };
}

function normalizeNumericInput(expression) {
  return normalizeInput(expression)
    .replace(/\\(sin|cos|tan|cot|sec|csc|log|ln|exp|sqrt|abs)\b/g, '$1')
    .replace(/\bln\s*\(/g, 'log(');
}

/**
 * 创建数值求值器：优先 mathjs；mathjs 无法解析的表达式回退 nerdamer。
 * 返回 { engine, evaluate(variables) }。
 */
export function createNumericEvaluator(expression, { variable = 'x', probes = [0.5, 1.2, -0.7] } = {}) {
  const src = normalizeNumericInput(expression).trim();
  if (!src) throw new Error('表达式为空');

  let mathError = null;
  let mathEval = null;
  try {
    const f = compileExpression(src);
    // mathjs 有些表达式能编译但求值会失败（如 diff(...)），用探测点确认可用
    for (const p of probes) {
      try {
        if (Number.isFinite(f({ [variable]: p }))) { mathEval = f; break; }
      } catch (e) {
        if (!mathError) mathError = e;
      }
    }
  } catch (e) {
    mathError = e;
  }
  if (mathEval) return { engine: 'mathjs', evaluate: mathEval };

  let parsed = null;
  let nerdError = null;
  try {
    parsed = nerdamer(src);
    parsed.toString();
    let usable = false;
    for (const p of probes) {
      try {
        if (Number.isFinite(Number(parsed.sub(variable, String(p)).evaluate().text()))) {
          usable = true;
          break;
        }
      } catch { /* try next probe */ }
    }
    if (!usable) nerdError = new Error('该表达式在给定范围内没有有效数值');
  } catch (e) {
    nerdError = e;
  }
  if (!parsed || nerdError) {
    const parts = [mathError ? friendlyError(mathError) : 'mathjs 无法数值求值'];
    if (nerdError) parts.push(`nerdamer: ${friendlyError(nerdError)}`);
    throw new Error(parts.join('；'));
  }
  return {
    engine: 'nerdamer',
    evaluate(variables = {}) {
      let node = parsed;
      for (const [key, value] of Object.entries(variables)) {
        node = node.sub(key, String(value));
      }
      let text;
      try {
        text = node.evaluate().text();
      } catch (e) {
        throw new Error(friendlyError(e));
      }
      const num = Number(text);
      if (!Number.isFinite(num)) throw new Error(`结果不是有效数字：${text}`);
      return num;
    },
  };
}

/** 用 nerdamer 把方程解成 variable = f(x) 的若干分支 */
export function solveForVariable(equation, variable = 'y') {
  const src = normalizeNumericInput(equation).trim();
  if (!src) throw new Error('方程为空');
  const m = src.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*([\s\S]+)$/);
  const lhs = m ? m[1] : '';
  const rhs = m ? m[2] : src;
  const eq = `${rhs}-(${lhs || '0'})`;
  let solution;
  try {
    solution = nerdamer.solve(eq, variable);
  } catch (e) {
    throw new Error(`无法解出 ${variable}：${friendlyError(e)}`);
  }
  const list = typeof solution?.toArray === 'function' ? solution.toArray() : [solution];
  const branches = list.map((v) => String(v)).filter(Boolean);
  if (!branches.length) throw new Error(`无法把方程解成 ${variable}=f(x) 的形式`);
  return branches;
}

/** 创建带常量与扩展函数的持久作用域，供 .math 脚本复用 */
export function createMathScope(initial = {}) {
  return { ...CONSTANTS, ...initial };
}

/** 在持久作用域中求值；赋值会写回 scope */
export function evaluateInScope(expression, scope) {
  return evalInScope(expression, scope);
}

/** mathjs 实例，供脚本定义函数等高级用法 */
export const mathEngine = math;

/** 按分号/换行切分多条语句；括号内的换行不切分 */
function splitStatements(source) {
  const text = String(source ?? '');
  const parts = [];
  let buf = '';
  let depth = 0;
  for (const ch of text) {
    if (ch === '(' || ch === '[') depth += 1;
    else if (ch === ')' || ch === ']') depth = Math.max(0, depth - 1);
    if ((ch === ';' || ch === '\n') && depth === 0) {
      parts.push(buf);
      buf = '';
    } else {
      buf += ch;
    }
  }
  parts.push(buf);
  return parts.map((s) => s.trim()).filter(Boolean);
}

/**
 * 求值一段「程序」：支持用分号或换行分隔的多条语句，以及 `name = 表达式` 赋值。
 * 后面的语句可以使用前面定义的变量。
 * 返回 { value, variables, steps }，steps 按顺序记录每条语句及其结果。
 */
export function evaluateProgram(source, variables = {}) {
  const statements = splitStatements(source);
  if (!statements.length) throw new Error('表达式为空');

  const env = { ...variables };
  const scope = { ...CONSTANTS, ...env };
  const steps = [];
  let last = null;

  statements.forEach((statement, index) => {
    const assign = /^([A-Za-z_][A-Za-z0-9_]*)\s*=(?!=)\s*([\s\S]+)$/.exec(statement);
    try {
      if (assign) {
        const name = assign[1];
        const rhs = assign[2].trim();
        if (!rhs) throw new Error('赋值缺少右侧表达式');
        const value = evalInScope(rhs, scope);
        scope[name] = value;
        env[name] = value;
        last = value;
        steps.push({ kind: 'assign', name, source: statement, value });
      } else {
        const value = evalInScope(statement, scope);
        last = value;
        steps.push({ kind: 'expr', source: statement, value });
      }
    } catch (e) {
      throw new Error(`第 ${index + 1} 条语句「${statement}」：${e?.message || e}`);
    }
  });

  return { value: last, variables: env, steps };
}

export function formatNumber(value, precision = 12) {
  if (!Number.isFinite(value)) return value > 0 ? 'Infinity' : (value < 0 ? '-Infinity' : 'NaN');
  if (Number.isInteger(value) && Math.abs(value) < 1e15) return String(value);
  const abs = Math.abs(value);
  if (abs !== 0 && (abs >= 1e15 || abs < 1e-6)) return value.toExponential(precision - 4).replace(/\.?0+e/, 'e');
  const s = value.toPrecision(precision);
  return String(Number(s));
}
