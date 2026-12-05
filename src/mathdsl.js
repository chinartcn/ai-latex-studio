/* .math 脚本（Math DSL）解释器：
   - 低级：mathjs 数值表达式、变量、函数定义、print
   - 高级：nerdamer 符号命令 simplify/expand/factor/solve/diff/integrate/defint/limit/subst
   - 数值变量会自动代入符号命令，符号结果可再赋给变量继续使用 */

import nerdamer from 'nerdamer';
import { createMathScope, evaluateInScope, formatNumber, mathEngine } from './math.js';
import { symbolicCompute } from './symbolic.js';

const SYMBOLIC_COMMANDS = new Set([
  'simplify', 'expand', 'factor', 'solve', 'diff', 'integrate', 'defint', 'limit', 'subst', 'substitute',
]);

const MAX_STATEMENTS = 200;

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

/**
 * 执行 .math 脚本。
 * 返回 { output, lastTex, lastLabel, variables, count }
 */
export function runMathScript(source) {
  const scope = createMathScope();
  const numericNames = new Set();
  const symbolicValues = {};
  const output = [];
  let lastTex = '';
  let lastLabel = '';
  let count = 0;

  const lines = String(source ?? '').split(/\r?\n/);

  const emit = (lineNo, text) => output.push(`L${lineNo}: ${text}`);

  for (let i = 0; i < lines.length; i += 1) {
    const raw = stripComment(lines[i]).trim();
    if (!raw) continue;

    for (const statement of splitTopLevel(raw, ';')) {
      count += 1;
      if (count > MAX_STATEMENTS) throw new Error(`脚本语句过多（最多 ${MAX_STATEMENTS} 条）`);

      const lineNo = i + 1;
      try {
        const printed = /^(?:print|show|display)\s*\(([\s\S]*)\)$/.exec(statement);
        if (printed) {
          const expr = printed[1].trim();
          const value = evaluateInScope(expr, scope);
          emit(lineNo, `${expr} = ${formatNumber(value)}`);
          continue;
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
          if (target) {
            if (res.operation === 'solve') throw new Error('solve 的结果不能赋值给变量');
            symbolicValues[target] = res.result;
            emit(lineNo, `${target} = ${res.result}`);
          } else {
            emit(lineNo, `${res.label}：${res.result}`);
          }
          continue;
        }

        // 函数定义交给 mathjs：f(x) = x^2 + 1
        const fn = /^([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]*)\)\s*=\s*([\s\S]+)$/.exec(statement);
        if (fn) {
          mathEngine.evaluate(statement, scope);
          emit(lineNo, `定义函数 ${fn[1]}(${fn[2].trim()})`);
          continue;
        }

        const value = evaluateInScope(statement, scope);
        if (assign) {
          numericNames.add(target);
          delete symbolicValues[target];
          emit(lineNo, `${target} = ${formatNumber(value)}`);
        } else {
          emit(lineNo, `${statement} = ${formatNumber(value)}`);
        }
      } catch (e) {
        throw new Error(`第 ${lineNo} 行「${statement}」：${e?.message || e}`);
      }
    }
  }

  if (!output.length) throw new Error('脚本没有任何可执行的语句');

  const variables = {};
  for (const name of numericNames) {
    if (typeof scope[name] === 'number') variables[name] = scope[name];
  }

  return { output: output.join('\n'), lastTex, lastLabel, variables, count };
}
