import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { renderMessage } from '../api.js';
import { renderKatex, renderMarkdown, streamingHtml } from '../markdown.js';
import { OreButton, OreSpinner, OreTag } from './Ore.jsx';

/* 同一段源码只请求一次；「重新编译」时按 force 清掉对应 key */
const cache = new Map();
const keyOf = (content, force) => `${force ? 'F|' : ''}${content}`;
function remember(map, key, value, limit = 120) {
  map.set(key, value);
  if (map.size > limit) map.delete(map.keys().next().value);
}

function copyText(text, toast) {
  navigator.clipboard?.writeText(text).then(
    () => toast?.('已复制 LaTeX 源码'),
    () => toast?.('复制失败，请手动选择'),
  );
}
function downloadSvg(svg, toast) {
  const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `figure-${Date.now()}.svg`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  toast?.('SVG 已下载');
}
/* 不用 DOMParser 处理 SVG：HTML 解析器会改写 viewBox/gradientUnits 等属性大小写 */
export function cleanSvg(svg) {
  return String(svg)
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '')
    .replace(/\son[a-z]+\s*=\s*"[^"]*"/gi, '')
    .replace(/\son[a-z]+\s*=\s*'[^']*'/gi, '');
}

const STATUS = {
  svg: ['SVG · 本地 TeX 编译', 'informative'],
  katex: ['KaTeX · 公式', 'primary'],
  unavailable: ['源码 · 未安装 TeX', 'warning'],
  error: ['编译失败', 'notice'],
  text: ['文本', 'secondary'],
};

function Figure({ block, recompile, toast }) {
  const r = block.render || {};
  const [label, tagVariant] = STATUS[r.kind] || ['LaTeX', 'secondary'];
  return (
    <div className="figure">
      <div className="figure-head">
        <div className="figure-title">
          <OreTag variant="primary" outlined>LaTeX</OreTag>
          <span className={`figure-status status-${r.kind}`}>{label}</span>
        </div>
        <div className="figure-actions">
          <OreButton variant="default" color="secondary" onClick={() => copyText(block.tex, toast)}>复制源码</OreButton>
          <OreButton variant="default" color="secondary" onClick={recompile}>重新编译</OreButton>
          {r.kind === 'svg' && (
            <OreButton variant="default" color="secondary" onClick={() => downloadSvg(r.svg, toast)}>下载 SVG</OreButton>
          )}
        </div>
      </div>
      {(r.kind === 'unavailable' || r.kind === 'error') && (
        <div className={`figure-note${r.kind === 'error' ? ' figure-error' : ''}`}>
          {r.reason || r.error || '暂无法渲染'}
        </div>
      )}
      <div className="figure-canvas">
        {r.kind === 'svg' ? (
          <div dangerouslySetInnerHTML={{ __html: cleanSvg(r.svg) }} />
        ) : r.kind === 'katex' ? (
          <div dangerouslySetInnerHTML={{ __html: renderKatex(r.tex, true) }} />
        ) : (
          <pre className="figure-source">{block.tex}</pre>
        )}
      </div>
      {r.log && <pre className="figure-source figure-log">{r.log}</pre>}
    </div>
  );
}

function BlockView({ block, recompile, toast }) {
  switch (block.type) {
    case 'text':
      return <div className="md" dangerouslySetInnerHTML={{ __html: renderMarkdown(block.text) }} />;
    case 'code':
      return <pre className="code"><code>{block.code}</code></pre>;
    case 'math':
      return <div className="math" dangerouslySetInnerHTML={{ __html: renderKatex(block.tex, block.display) }} />;
    case 'latex':
      return <Figure block={block} recompile={recompile} toast={toast} />;
    default:
      return null;
  }
}

export function MessageContent({ content, streaming = false, toast }) {
  const [blocks, setBlocks] = useState(() => cache.get(keyOf(content, false)) || null);
  const [force, setForce] = useState(0);
  const toastRef = useRef(toast);
  toastRef.current = toast;

  const load = useCallback(async () => {
    if (streaming) return;
    const key = keyOf(content, force > 0);
    if (force > 0) cache.delete(key); // 「重新编译」必须真打服务端，不能命中前端缓存
    const hit = cache.get(key);
    if (hit) { setBlocks(hit); return; }
    try {
      const data = await renderMessage(content, force > 0);
      remember(cache, key, data);
      setBlocks(data);
    } catch (e) {
      setBlocks([{ type: 'text', text: String(content || '') }]);
      toastRef.current?.(e.message || '渲染失败，已显示源码');
    }
  }, [content, streaming, force]);

  useEffect(() => { load(); }, [load]);

  const recompile = useCallback(() => setForce((n) => n + 1), []);
  const html = useMemo(() => streamingHtml(content || ''), [content]);

  if (streaming) {
    return (
      <div className="msg-content">
        <div dangerouslySetInnerHTML={{ __html: html }} />
        <div className="typing"><OreSpinner /> 正在生成…</div>
      </div>
    );
  }
  return (
    <div className="msg-content">
      {blocks === null ? (
        <div className="typing"><OreSpinner /> 正在排版公式与图形…</div>
      ) : (
        blocks.map((b, i) => <BlockView key={i} block={b} recompile={recompile} toast={toast} />)
      )}
    </div>
  );
}

export function MessageRow({ message, model, streaming = false, toast }) {
  const isUser = message.role === 'user';
  const time = (() => {
    try { return new Date(message.createdAt || Date.now()).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }); }
    catch { return ''; }
  })();
  return (
    <div className={`msg-row ${isUser ? 'user' : 'assistant'}`}>
      <div className="avatar">{isUser ? '我' : 'AI'}</div>
      <div className="bubble">
        <div className="msg-meta">
          <span>{isUser ? '你' : `AI · ${model || ''}`}</span>
          <span className="msg-time">{time}</span>
        </div>
        <MessageContent content={message.content || ''} streaming={streaming} toast={toast} />
      </div>
    </div>
  );
}


