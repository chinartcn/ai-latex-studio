/* 安全数学表达式求值：不依赖 eval，支持变量、常量、常见函数、幂与阶乘。
   供 math_eval 工具使用。 */

const CONSTANTS = {
  pi: Math.PI,
  PI: Math.PI,
  π: Math.PI,
  e: Math.E,
  E: Math.E,
  tau: Math.PI * 2,
  inf: Infinity,
  phi: (1 + Math.sqrt(5)) / 2,
};

const FUNCTIONS = {
  sin: (x) => Math.sin(x),
  cos: (x) => Math.cos(x),
  tan: (x) => Math.tan(x),
  asin: (x) => Math.asin(x),
  acos: (x) => Math.acos(x),
  atan: (x) => Math.atan(x),
  atan2: (y, x) => Math.atan2(y, x),
  sinh: (x) => Math.sinh(x),
  cosh: (x) => Math.cosh(x),
  tanh: (x) => Math.tanh(x),
  asinh: (x) => Math.asinh(x),
  acosh: (x) => Math.acosh(x),
  atanh: (x) => Math.atanh(x),
  cot: (x) => 1 / Math.tan(x),
  sec: (x) => 1 / Math.cos(x),
  csc: (x) => 1 / Math.sin(x),
  sqrt: (x) => Math.sqrt(x),
  cbrt: (x) => Math.cbrt(x),
  abs: (x) => Math.abs(x),
  ln: (x) => Math.log(x),
  log: (x) => Math.log(x),
  log10: (x) => Math.log10(x),
  log2: (x) => Math.log2(x),
  log1p: (x) => Math.log1p(x),
  exp: (x) => Math.exp(x),
  expm1: (x) => Math.expm1(x),
  sigmoid: (x) => 1 / (1 + Math.exp(-x)),
  relu: (x) => Math.max(0, x),
  floor: (x) => Math.floor(x),
  ceil: (x) => Math.ceil(x),
  trunc: (x) => Math.trunc(x),
  round: (x) => Math.round(x),
  sign: (x) => Math.sign(x),
  min: (...a) => Math.min(...a),
  max: (...a) => Math.max(...a),
  pow: (a, b) => Math.pow(a, b),
  hypot: (...a) => Math.hypot(...a),
  deg: (x) => (x * 180) / Math.PI,
  rad: (x) => (x * Math.PI) / 180,
};

function tokenize(input) {
  const src = String(input || '')
    .replace(/[×·]/g, '*')
    .replace(/\*\*/g, '^')
    .replace(/÷/g, '/')
    .replace(/−/g, '-')
    .replace(/π/g, 'pi');
  const tokens = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) { i += 1; continue; }
    if (/[0-9.]/.test(ch)) {
      const m = /^[0-9]*\.?[0-9]+(?:[eE][+-]?[0-9]+)?/.exec(src.slice(i));
      if (!m) throw new Error(`无法解析数字：${src.slice(i, i + 8)}`);
      tokens.push({ type: 'num', value: m[0] });
      i += m[0].length;
      continue;
    }
    if (/[A-Za-z_π]/.test(ch)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i));
      const name = m ? m[0] : ch;
      tokens.push({ type: 'id', value: name });
      i += name.length;
      continue;
    }
    if ('+-*/%^(),!'.includes(ch)) {
      tokens.push({ type: 'op', value: ch });
      i += 1;
      continue;
    }
    throw new Error(`不支持的字符：${ch}`);
  }
  return tokens;
}

function factorial(n) {
  if (!Number.isInteger(n) || n < 0) throw new Error('阶乘只支持非负整数');
  if (n > 170) return Infinity;
  let r = 1;
  for (let i = 2; i <= n; i += 1) r *= i;
  return r;
}

export function evaluateExpression(expression, variables = {}) {
  const tokens = tokenize(expression);
  if (!tokens.length) throw new Error('表达式为空');
  let pos = 0;
  const peek = () => tokens[pos];
  const take = () => tokens[pos++];

  const isOp = (v) => peek() && peek().type === 'op' && peek().value === v;
  const startsPrimary = () => {
    const t = peek();
    if (!t) return false;
    return t.type === 'num' || t.type === 'id' || (t.type === 'op' && t.value === '(');
  };

  function parseExpr() {
    let v = parseTerm();
    while (isOp('+') || isOp('-')) {
      const op = take().value;
      const r = parseTerm();
      v = op === '+' ? v + r : v - r;
    }
    return v;
  }

  function parseTerm() {
    let v = parseImplicit();
    while (isOp('*') || isOp('/') || isOp('%')) {
      const op = take().value;
      const r = parseImplicit();
      if (op === '*') v *= r;
      else if (op === '/') v /= r;
      else v %= r;
    }
    return v;
  }

  // 隐式乘法：2pi、3x、2(x+1)、(a+b)(c+d)
  function parseImplicit() {
    let v = parseUnary();
    while (startsPrimary()) v *= parseUnary();
    return v;
  }

  function parseUnary() {
    if (isOp('+')) { take(); return parseUnary(); }
    if (isOp('-')) { take(); return -parseUnary(); }
    return parsePower();
  }

  function parsePower() {
    const base = parsePostfix();
    if (isOp('^')) {
      take();
      // 右结合，且允许 -2^-3 这类写法
      return Math.pow(base, parseUnary());
    }
    return base;
  }

  function parsePostfix() {
    let v = parsePrimary();
    while (isOp('!')) { take(); v = factorial(v); }
    return v;
  }

  function parsePrimary() {
    const t = take();
    if (!t) throw new Error('表达式意外结束');
    if (t.type === 'num') return Number(t.value);
    if (t.type === 'op' && t.value === '(') {
      const v = parseExpr();
      if (!isOp(')')) throw new Error('缺少右括号');
      take();
      return v;
    }
    if (t.type === 'id') {
      const name = t.value;
      if (isOp('(')) {
        take();
        const args = [];
        if (!isOp(')')) {
          args.push(parseExpr());
          while (isOp(',')) { take(); args.push(parseExpr()); }
        }
        if (!isOp(')')) throw new Error('函数调用缺少右括号');
        take();
        const fn = FUNCTIONS[name];
        if (!fn) throw new Error(`未知函数：${name}`);
        return fn(...args);
      }
      if (Object.prototype.hasOwnProperty.call(variables, name)) {
        const v = Number(variables[name]);
        if (!Number.isFinite(v)) throw new Error(`变量 ${name} 不是有效数字`);
        return v;
      }
      if (Object.prototype.hasOwnProperty.call(CONSTANTS, name)) return CONSTANTS[name];
      // 允许单字母变量未传值时按 0 处理会掩盖错误，这里直接报错
      throw new Error(`未知标识符：${name}`);
    }
    throw new Error(`无法解析：${t.value}`);
  }

  const value = parseExpr();
  if (pos < tokens.length) throw new Error(`表达式有多余内容：${tokens[pos].value}`);
  if (Number.isNaN(value)) throw new Error('结果为 NaN');
  return value;
}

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
  const steps = [];
  let last = null;

  statements.forEach((statement, index) => {
    const assign = /^([A-Za-z_][A-Za-z0-9_]*)\s*=(?!=)\s*([\s\S]+)$/.exec(statement);
    try {
      if (assign) {
        const name = assign[1];
        const rhs = assign[2].trim();
        if (!rhs) throw new Error('赋值缺少右侧表达式');
        const value = evaluateExpression(rhs, env);
        env[name] = value;
        last = value;
        steps.push({ kind: 'assign', name, source: statement, value });
      } else {
        const value = evaluateExpression(statement, env);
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
