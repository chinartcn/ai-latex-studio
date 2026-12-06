/* Tailwind 子集编译：按 widget / 扩展页面里实际出现的 class 生成对应 utilities。
   使用 safelist 精确生成，避免产出整份 Tailwind（几 MB）或依赖 content 扫描。 */
import postcss from 'postcss';
import tailwindcss from 'tailwindcss';

const cache = new Map();
const MAX_CLASSES = 1500;

function validClass(c) {
  if (typeof c !== 'string') return false;
  if (!c || c.length > 160) return false;
  if (/[\s"'`<>{}]/.test(c)) return false;
  // 排除 URL、明显不是类名的字符串
  if (/^https?:/i.test(c) || c.includes('://')) return false;
  return true;
}

export function normalizeClasses(input) {
  const out = [];
  const seen = new Set();
  for (const raw of Array.isArray(input) ? input : []) {
    const token = String(raw || '').trim();
    if (!validClass(token) || seen.has(token)) continue;
    seen.add(token);
    out.push(token);
    if (out.length >= MAX_CLASSES) break;
  }
  return out.sort();
}

/** 编译一组 class 对应的 Tailwind utilities；结果按集合缓存 */
export async function compileTailwind(classes) {
  const list = normalizeClasses(classes);
  if (!list.length) return '';
  const key = list.join(' ');
  if (cache.has(key)) return cache.get(key);

  const result = await postcss([
    tailwindcss({
      content: [{ raw: '<div></div>', extension: 'html' }],
      safelist: list,
      corePlugins: { preflight: false },
    }),
  ]).process('@tailwind utilities;', { from: undefined });

  const css = result.css || '';
  cache.set(key, css);
  if (cache.size > 80) cache.delete(cache.keys().next().value);
  return css;
}
