/* 符号计算：基于 nerdamer，支持化简、展开、因式分解、解方程、求导、积分、极限、代入。
   普通数值计算仍由 math.js（mathjs）负责。 */

import nerdamer from 'nerdamer';

const OPERATIONS = {
  simplify: '化简',
  expand: '展开',
  factor: '因式分解',
  solve: '解方程',
  diff: '求导',
  integrate: '积分',
  defint: '定积分',
  limit: '极限',
  substitute: '代入',
};

const STEP_OPS = new Set(['simplify', 'expand', 'factor']);

function cleanError(e) {
  const raw = String(e?.message || e);
  return raw.split('\n').find((line) => line.trim()) || raw;
}

/** 兼容常见写法：LaTeX 函数名、ln（nerdamer 用 log 表示自然对数）、π、∞ */
function normalizeSymbolicInput(text) {
  return String(text ?? '')
    .replace(/\\(sin|cos|tan|log|ln|exp|sqrt|abs)\b/g, '$1')
    .replace(/\bln\s*\(/g, 'log(')
    .replace(/π/g, 'pi')
    .replace(/∞/g, 'Infinity');
}

function normalizePoint(value) {
  if (value === undefined || value === null || String(value).trim() === '') {
    throw new Error('缺少积分上下限或极限点');
  }
  if (typeof value === 'number') return String(value);
  return String(value)
    .trim()
    .replace(/π/g, 'pi')
    .replace(/\binf(?:inity)?\b/gi, 'Infinity');
}

function normalizeVariable(value) {
  const name = String(value || 'x').trim();
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new Error(`变量名不合法：${name}`);
  return name;
}

function asExpression(text) {
  return nerdamer(String(text ?? '').trim());
}

function toTex(value) {
  try {
    if (value && typeof value.toTeX === 'function') return value.toTeX();
  } catch { /* fall through */ }
  const text = String(value ?? '');
  try { return nerdamer(text).toTeX(); } catch { return text; }
}

/**
 * nerdamer 遇到 "a=1; b=..." 这类多语句时只会返回一个没有 toTeX 的对象。
 * 这里先按顺序解析赋值，把前面定义的变量代入后面的表达式，再取出最后一条作为目标。
 */
function resolveScript(text) {
  const chunks = String(text)
    .split(/;\s*|\r?\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (chunks.length < 2) return null;

  const env = {};
  const rows = [];
  let target = '';
  let hasAssign = false;

  for (const chunk of chunks) {
    const m = chunk.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*([\s\S]+)$/);
    const rhs = m ? m[2].trim() : chunk;
    if (!rhs) continue;
    let value;
    try {
      value = Object.keys(env).length ? nerdamer(rhs, env) : nerdamer(rhs);
    } catch (e) {
      throw new Error(`解析“${chunk}”失败：${cleanError(e)}`);
    }
    if (m) {
      hasAssign = true;
      env[m[1]] = value.toString();
      rows.push({ name: m[1], value });
    } else {
      rows.push({ name: '', value });
    }
    target = value.toString();
  }

  if (!target) return null;
  return { rows, target, hasAssign };
}

function basicValue(text, operation) {
  const value = asExpression(text);
  if (operation === 'simplify') return value.simplify();
  if (operation === 'expand') return value.expand();
  return value.factor();
}

const STEP_LABEL = { simplify: '化简', expand: '展开', factor: '因式分解' };

/** 定积分优先用原函数 F(b)-F(a)，能得到精确结果；失败再退回数值积分 */
function definiteIntegral(expr, variable, lower, upper) {
  try {
    const antiderivative = asExpression(expr).integrate(variable);
    const at = (point) => nerdamer(antiderivative.toString()).sub(variable, point);
    const value = nerdamer(`(${at(upper).toString()})-(${at(lower).toString()})`).simplify();
    return { value, antiderivative, exact: true };
  } catch {
    const value = nerdamer.defint(expr, variable, lower, upper);
    return { value, antiderivative: null, exact: false };
  }
}

/**
 * 执行符号计算。
 * 返回 { operation, label, expression, variable, result, tex, note? }
 */
export function symbolicCompute(args = {}) {
  const operation = String(args.operation || '').trim();
  if (!OPERATIONS[operation]) {
    throw new Error(`不支持的运算：${operation || '(空)'}；可用：${Object.keys(OPERATIONS).join('/')}`);
  }
  const expression = normalizeSymbolicInput(String(args.expression || '').trim());
  if (!expression) throw new Error('表达式不能为空');
  const variable = normalizeVariable(args.variable);
  const label = OPERATIONS[operation];

  let result = '';
  let tex = '';
  let note = '';

  try {
    // solve 的方程里本来就有等号，不能按赋值脚本拆分
    const script = operation === 'solve' ? null : resolveScript(expression);
    const target = script ? script.target : expression;

    if (STEP_OPS.has(operation)) {
      if (script) {
        const rows = script.rows.map((row) => {
          const value = basicValue(row.value.toString(), operation);
          return { name: row.name, text: value.toString(), tex: toTex(value) };
        });
        result = rows.map((r) => (r.name ? `${r.name} = ${r.text}` : r.text)).join('\n');
        tex = rows.length === 1
          ? (rows[0].name ? `${rows[0].name} = ${rows[0].tex}` : rows[0].tex)
          : `\\begin{aligned}${rows.map((r) => (
            r.name ? `${r.name} &= ${r.tex}` : r.tex
          )).join('\\\\')}\\end{aligned}`;
        note = `已按顺序代入赋值，逐条${STEP_LABEL[operation]}。`;
      } else {
        const value = basicValue(expression, operation);
        result = value.toString();
        tex = toTex(value);
      }
    } else if (operation === 'solve') {
      const solutions = nerdamer.solve(expression, variable).toArray();
      if (!solutions.length) throw new Error('未求出解');
      result = solutions.map((s) => `${variable} = ${s.toString()}`).join(', ');
      const parts = solutions.map((s) => toTex(s));
      tex = parts.length > 1
        ? `\\begin{aligned}${parts.map((p) => `${variable} &= ${p}`).join('\\\\')}\\end{aligned}`
        : `${variable} = ${parts[0]}`;
      if (result.includes('_n')) note = '解中含整数参数 _n（可取任意整数）。';
    } else if (operation === 'diff') {
      const order = Math.max(1, Math.min(10, Math.round(Number(args.order) || 1)));
      let value = asExpression(target);
      for (let i = 0; i < order; i += 1) value = value.diff(variable);
      result = value.toString();
      tex = toTex(value);
      if (script) note = '已按顺序代入赋值，对最后一条表达式求导。';
    } else if (operation === 'integrate') {
      const value = asExpression(target).integrate(variable);
      result = `${value.toString()} + C`;
      tex = `${toTex(value)} + C`;
      if (value.toString().includes('integrate(')) note = '未能求出初等原函数，结果以积分形式保留。';
      if (script) note = '已按顺序代入赋值，对最后一条表达式积分。';
    } else if (operation === 'defint') {
      const lower = normalizePoint(args.lower);
      const upper = normalizePoint(args.upper);
      const { value, exact } = definiteIntegral(target, variable, lower, upper);
      result = value.toString();
      tex = toTex(value);
      if (!exact) note = '未能得到精确原函数，已退回数值积分，结果为近似值。';
      if (script) note = `${note ? `${note} ` : ''}已按顺序代入赋值，对最后一条表达式积分。`;
    } else if (operation === 'limit') {
      const at = normalizePoint(args.at);
      const value = nerdamer(`limit(${target}, ${variable}, ${at})`);
      result = value.toString();
      tex = toTex(value);
      if (result.includes('limit(')) note = '未能求出该极限，结果以极限形式保留。';
      if (script) note = `${note ? `${note} ` : ''}已按顺序代入赋值，对最后一条表达式求极限。`;
    } else if (operation === 'substitute') {
      const substitutions = args.substitutions;
      if (!substitutions || typeof substitutions !== 'object' || Array.isArray(substitutions)) {
        throw new Error('substitute 需要 substitutions 对象，例如 {"x": 2}');
      }
      const pairs = {};
      for (const [key, val] of Object.entries(substitutions)) {
        normalizeVariable(key);
        if (val === undefined || val === null) throw new Error(`变量 ${key} 的代入值无效`);
        pairs[key] = String(val);
      }
      if (!Object.keys(pairs).length) throw new Error('substitutions 不能为空');
      const value = nerdamer(target, pairs).simplify();
      result = value.toString();
      tex = toTex(value);
      if (script) note = '已按顺序代入赋值，对最后一条表达式求值。';
    }
  } catch (e) {
    throw new Error(`${label}失败：${cleanError(e)}`);
  }

  if (!result && !tex) throw new Error(`${label}没有得到结果`);
  return { operation, label, expression, variable, result, tex, note };
}
