import showdown from 'showdown';
import katex from 'katex';

/* Showdown 只渲染「剩下的 Markdown」：服务端已经把 $$ / \[ / \( / ```LaTeX 切走，
   所以这里拿到的 text 块里不会含有公式源码，不会被 Markdown 转义破坏。 */
const converter = new showdown.Converter({
  noHeaderId: true,
  strikethrough: true,
  tables: true,
  tasklists: true,
  emoji: true,
  ghCodeBlocks: true,
  omitExtraWLInCodeBlocks: true,
  simpleLineBreaks: false,
  openLinksInNewWindow: true,
  literalMidWordUnderscores: false,
});
converter.setFlavor('github');

/** 轻量 HTML 消毒：AI 输出不可信，移除脚本、事件属性、危险协议与危险标签 */
export function sanitizeHtml(html, { allowSvg = false } = {}) {
  const doc = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html');
  const root = doc.body.firstElementChild;
  const dangerTags = allowSvg
    ? ['script', 'iframe', 'object', 'embed', 'foreignobject', 'style', 'link', 'meta']
    : ['script', 'iframe', 'object', 'embed', 'svg', 'foreignobject', 'style', 'link', 'meta'];
  root.querySelectorAll(dangerTags.join(',')).forEach((el) => el.remove());
  root.querySelectorAll('*').forEach((el) => {
    [...el.attributes].forEach((attr) => {
      const n = attr.name.toLowerCase();
      const v = attr.value.trim().toLowerCase();
      if (n.startsWith('on') || ((n === 'href' || n === 'src' || n === 'xlink:href') && /^(javascript|data|vbscript):/.test(v))) {
        el.removeAttribute(attr.name);
      }
    });
    if (el.tagName === 'A') {
      el.setAttribute('rel', 'noopener noreferrer');
      el.setAttribute('target', '_blank');
    }
  });
  return root.innerHTML;
}

export function renderMarkdown(text) {
  if (!text) return '';
  return sanitizeHtml(converter.makeHtml(text));
}

export function renderKatex(tex, display = false) {
  try {
    return katex.renderToString(tex, {
      displayMode: Boolean(display),
      throwOnError: false,
      strict: false,
      trust: false,
      output: 'html',
    });
  } catch {
    return `<code class="inline">${escapeHtml(tex)}</code>`;
  }
}

export function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

/** 原始流式文本（不跑 showdown，避免未闭合的 ``` 把页面搞乱） */
export function streamingHtml(text) {
  return `<div class="plain">${escapeHtml(text)}</div>`;
}
