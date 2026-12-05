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

function cleanError(e) {
  const raw = String(e?.message || e);
  return raw.split('\n').find((line) => line.trim()) || raw;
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
  const expression = String(args.expression || '').trim();
  if (!expression) throw new Error('表达式不能为空');
  const variable = normalizeVariable(args.variable);
  const label = OPERATIONS[operation];

  let result = '';
  let tex = '';
  let note = '';

  try {
    if (operation === 'simplify') {
      const value = asExpression(expression).simplify();
      result = value.toString();
      tex = value.toTeX();
    } else if (operation === 'expand') {
      const value = asExpression(expression).expand();
      result = value.toString();
      tex = value.toTeX();
    } else if (operation === 'factor') {
      const value = asExpression(expression).factor();
      result = value.toString();
      tex = value.toTeX();
    } else if (operation === 'solve') {
      const solutions = nerdamer.solve(expression, variable).toArray();
      if (!solutions.length) throw new Error('未求出解');
      result = solutions.map((s) => `${variable} = ${s.toString()}`).join(', ');
      const parts = solutions.map((s) => s.toTeX());
      tex = parts.length > 1
        ? `\\begin{aligned}${parts.map((p) => `${variable} &= ${p}`).join('\\\\')}\\end{aligned}`
        : `${variable} = ${parts[0]}`;
      if (result.includes('_n')) note = '解中含整数参数 _n（可取任意整数）。';
    } else if (operation === 'diff') {
      const order = Math.max(1, Math.min(10, Math.round(Number(args.order) || 1)));
      let value = asExpression(expression);
      for (let i = 0; i < order; i += 1) value = value.diff(variable);
      result = value.toString();
      tex = value.toTeX();
    } else if (operation === 'integrate') {
      const value = asExpression(expression).integrate(variable);
      result = `${value.toString()} + C`;
      tex = `${value.toTeX()} + C`;
      if (value.toString().includes('integrate(')) note = '未能求出初等原函数，结果以积分形式保留。';
    } else if (operation === 'defint') {
      const lower = normalizePoint(args.lower);
      const upper = normalizePoint(args.upper);
      const { value, exact } = definiteIntegral(expression, variable, lower, upper);
      result = value.toString();
      tex = value.toTeX();
      if (!exact) note = '未能得到精确原函数，已退回数值积分，结果为近似值。';
    } else if (operation === 'limit') {
      const at = normalizePoint(args.at);
      const value = nerdamer(`limit(${expression}, ${variable}, ${at})`);
      result = value.toString();
      tex = value.toTeX();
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
      const value = nerdamer(expression, pairs).simplify();
      result = value.toString();
      tex = value.toTeX();
    }
  } catch (e) {
    throw new Error(`${label}失败：${cleanError(e)}`);
  }

  if (!result && !tex) throw new Error(`${label}没有得到结果`);
  return { operation, label, expression, variable, result, tex, note };
}
