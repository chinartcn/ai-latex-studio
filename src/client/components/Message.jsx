import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { parseMessage, renderSource } from '../api.js';
import { renderKatex, renderMarkdown, streamingHtml } from '../markdown.js';
import { OreButton, OreSpinner, OreTag } from './Ore.jsx';
import { AlertTriangle, ChevronDown, ChevronRight, FileText, RefreshCw, Settings } from 'lucide-react';

/* 同一段源码只请求一次；「重新编译」时按 force 清掉对应 key */
const cache = new Map();
const keyOf = (content, force) => `${force ? 'F|' : ''}${content}`;
function remember(map, key, value, limit = 120) {
  map.set(key, value);
  if (map.size > limit) map.delete(map.keys().next().value);
}

function copyText(text, toast, okMessage = '已复制 LaTeX 源码') {
  navigator.clipboard?.writeText(text).then(
    () => toast?.(okMessage),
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

/* 用 <img> 承载 SVG：每张图独立文档，避免多个内联 SVG 的 id/样式互相污染，
   也保证网页显示与下载下来的单文件完全一致 */
export function svgDataUrl(svg) {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(cleanSvg(svg))}`;
}

/** 过小的 SVG 自动放大；正常尺寸保持原样 */
export function SvgImage({ src, alt = 'LaTeX 图形', className = '' }) {
  const [displayWidth, setDisplayWidth] = useState(null);
  const boxRef = useRef(null);

  const handleLoad = (e) => {
    const img = e.currentTarget;
    const nw = img.naturalWidth;
    const nh = img.naturalHeight;
    if (!nw || !nh) return;
    const maxW = boxRef.current?.clientWidth || nw;
    if (nw >= 360 && nh >= 160) { setDisplayWidth(null); return; }
    const scale = Math.min(4, Math.max(360 / nw, 160 / nh));
    const width = Math.min(nw * scale, maxW);
    setDisplayWidth(width > nw + 1 ? Math.round(width) : null);
  };

  return (
    <div className={`svg-image ${className}`} ref={boxRef}>
      <img src={src} alt={alt} onLoad={handleLoad}
           style={displayWidth ? { width: `${displayWidth}px` } : undefined} />
    </div>
  );
}

export function SvgFullscreen({ src, alt = 'LaTeX 图形', onClose }) {
  const [size, setSize] = useState(null);

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const handleLoad = (e) => {
    const img = e.currentTarget;
    const nw = img.naturalWidth;
    const nh = img.naturalHeight;
    if (!nw || !nh) return;
    const scale = Math.min((window.innerWidth * 0.92) / nw, (window.innerHeight * 0.88) / nh);
    setSize({ width: Math.round(nw * scale), height: Math.round(nh * scale) });
  };

  return createPortal(
    <div className="svg-fullscreen" onClick={onClose} role="dialog" aria-modal="true">
      <button className="svg-fullscreen-close" onClick={onClose} aria-label="关闭全屏">×</button>
      <img src={src} alt={alt} onLoad={handleLoad} style={size || undefined}
           onClick={(e) => e.stopPropagation()} />
    </div>,
    document.body,
  );
}

const STATUS = {
  svg: ['SVG · 本地 TeX 编译', 'informative'],
  katex: ['KaTeX · 公式', 'primary'],
  unavailable: ['源码 · 未安装 TeX', 'warning'],
  error: ['编译失败', 'notice'],
  pending: ['编译中…', 'secondary'],
  text: ['文本', 'secondary'],
};

/* 代码块：右上角复制，语言标签 */
function CodeBlock({ code, lang, toast }) {
  return (
    <div className="code-block">
      <div className="code-block-head">
        <span className="code-lang">{lang || 'code'}</span>
        <button className="code-copy" onClick={() => copyText(code, toast, '已复制代码')} title="复制代码">
          复制
        </button>
      </div>
      <pre className="code"><code>{code}</code></pre>
    </div>
  );
}

/** 从编译日志里提取出错行号，支持 "l.42" / "on line 42" 两种常见格式 */
function parseErrorLines(render, tex) {
  const text = [render?.error, render?.log].filter(Boolean).join('\n');
  const lines = new Set();
  let m;
  const re1 = /(?:^|\n)\s*l\.(\d+)/g;
  while ((m = re1.exec(text)) !== null) lines.add(Number(m[1]));
  const re2 = /on line (\d+)/gi;
  while ((m = re2.exec(text)) !== null) lines.add(Number(m[1]));
  const total = String(tex || '').split('\n').length;
  return [...lines].filter((n) => n >= 1 && n <= total + 2).sort((a, b) => a - b);
}

function Figure({ block, recompile, toast, onFix, onSendToEditor }) {
  const [localRender, setLocalRender] = useState(null);
  const r = localRender || block.render || {};
  const [label, tagVariant] = STATUS[r.kind] || ['LaTeX', 'secondary'];
  const [fullscreen, setFullscreen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draftTex, setDraftTex] = useState(block.tex || '');
  const [compiling, setCompiling] = useState(false);
  const [showSource, setShowSource] = useState(false);
  const svgSrc = useMemo(() => (r.kind === 'svg' ? svgDataUrl(r.svg) : ''), [r.kind, r.svg]);
  const errorLines = useMemo(() => (r.kind === 'error' ? parseErrorLines(r, block.tex) : []), [r.kind, r, block.tex]);

  const compileEdited = async () => {
    const src = draftTex.trim();
    if (!src || compiling) return;
    setCompiling(true);
    try {
      const next = await renderSource(src, true);
      setLocalRender(next);
      if (next.kind === 'svg') toast?.('编译成功');
      else if (next.kind === 'error') toast?.('编译失败，请检查源码');
      else toast?.(next.reason || 'TeX 引擎不可用');
    } catch (e) {
      setLocalRender({ kind: 'error', error: e.message || '编译失败', log: '' });
    } finally {
      setCompiling(false);
    }
  };

  const askAiFix = () => {
    const log = [r.error || r.reason, r.log].filter(Boolean).join('\n').slice(-3000);
    const prompt = `LaTeX 编译失败，请修复下面的源码并重新用 latex_render 渲染。\n\n源码：\n\`\`\`latex\n${block.tex}\n\`\`\`\n\n错误日志：\n\`\`\`\n${log}\n\`\`\``;
    onFix?.(prompt);
  };

  return (
    <div className="figure">
      <div className="figure-head">
        <div className="figure-title">
          <OreTag variant="primary" outlined>LaTeX</OreTag>
          <span className={`figure-status status-${r.kind}`}>{label}</span>
        </div>
        <div className="figure-actions">
          <OreButton variant="default" color="secondary" onClick={() => copyText(block.tex, toast)}>复制源码</OreButton>
          <OreButton variant="default" color="secondary" onClick={() => setEditing((v) => !v)}>
            {editing ? '收起源码' : '编辑源码'}
          </OreButton>
          <OreButton variant="default" color="secondary" onClick={recompile}>重新编译</OreButton>
          {onSendToEditor && (
            <OreButton variant="default" color="secondary"
                       onClick={() => onSendToEditor(editing ? draftTex : block.tex)}>发送到编辑器</OreButton>
          )}
          {(r.kind === 'error' || r.kind === 'unavailable') && onFix && (
            <OreButton variant="default" color="secondary" onClick={askAiFix}>让 AI 修复</OreButton>
          )}
          {(r.kind === 'error' || r.kind === 'unavailable') && (
            <OreButton variant="default" color="secondary"
                       onClick={() => copyText([r.error || r.reason, r.log].filter(Boolean).join('\n\n'), toast, '报错已复制')}>
              复制报错
            </OreButton>
          )}
          {r.kind === 'svg' && (
            <>
              <OreButton variant="default" color="secondary" onClick={() => setFullscreen(true)}>全屏</OreButton>
              <OreButton variant="default" color="secondary" onClick={() => downloadSvg(r.svg, toast)}>下载 SVG</OreButton>
            </>
          )}
        </div>
      </div>
      {r.kind === 'error' ? (
        <div className="latex-error-card">
          <div className="latex-error-head">
            <span>编译失败</span>
            {errorLines.length > 0 && (
              <span className="latex-error-lines">第 {errorLines.join('、')} 行</span>
            )}
          </div>
          <div className="latex-error-msg">{r.error || '未知错误'}</div>
          {editing ? (
            <div className="latex-edit">
              <textarea className="latex-edit-input" spellCheck={false} value={draftTex}
                        onChange={(e) => setDraftTex(e.target.value)} />
              <div className="latex-edit-actions">
                <OreButton variant="hero" onClick={compileEdited} loading={compiling} disabled={compiling}>
                  {compiling ? '编译中…' : '重新编译'}
                </OreButton>
                <OreButton color="secondary" onClick={() => setDraftTex(block.tex)}>还原</OreButton>
              </div>
            </div>
          ) : (
            <div className="latex-code">
              {String(block.tex || '').split('\n').map((ln, i) => (
                <div key={i} className={`latex-code-line${errorLines.includes(i + 1) ? ' is-error' : ''}`}>
                  <span className="latex-ln">{i + 1}</span>
                  <code>{ln || ' '}</code>
                </div>
              ))}
            </div>
          )}
          {r.log && <pre className="figure-source figure-log">{r.log}</pre>}
        </div>
      ) : (
        <>
          {(r.kind === 'unavailable') && (
            <div className="figure-note">{r.reason || '暂无法渲染'}</div>
          )}
          <div className="figure-canvas">
            {r.kind === 'pending' ? (
              <div className="figure-pending"><OreSpinner /> 正在编译图形…</div>
            ) : r.kind === 'svg' ? (
              <SvgImage src={svgSrc} alt="LaTeX 图形" className="figure-svg" />
            ) : r.kind === 'katex' ? (
              <div dangerouslySetInnerHTML={{ __html: renderKatex(r.tex, true) }} />
            ) : editing ? (
              <div className="latex-edit">
                <textarea className="latex-edit-input" spellCheck={false} value={draftTex}
                          onChange={(e) => setDraftTex(e.target.value)} />
                <div className="latex-edit-actions">
                  <OreButton variant="hero" onClick={compileEdited} loading={compiling} disabled={compiling}>
                    {compiling ? '编译中…' : '重新编译'}
                  </OreButton>
                  <OreButton color="secondary" onClick={() => setDraftTex(block.tex)}>还原</OreButton>
                </div>
              </div>
            ) : (
              <pre className="figure-source">{block.tex}</pre>
            )}
          </div>
          {r.log && !localRender && <pre className="figure-source figure-log">{r.log}</pre>}
        </>
      )}
      {fullscreen && <SvgFullscreen src={svgSrc} onClose={() => setFullscreen(false)} />}
    </div>
  );
}

function SvgBlock({ block, toast, id }) {
  const [fullscreen, setFullscreen] = useState(false);
  const src = useMemo(() => svgDataUrl(block.svg), [block.svg]);
  return (
    <div className="figure">
      <div className="figure-head">
        <div className="figure-title">
          <OreTag variant="primary" outlined>SVG</OreTag>
          <span className="figure-status status-svg">矢量图</span>
          {id && <span className="artifact-id" title={id}>#{id}</span>}
        </div>
        <div className="figure-actions">
          <OreButton variant="default" color="secondary"
                     onClick={() => copyText(block.svg, toast, 'SVG 源码已复制')}>复制源码</OreButton>
          <OreButton variant="default" color="secondary" onClick={() => setFullscreen(true)}>全屏</OreButton>
          <OreButton variant="default" color="secondary"
                     onClick={() => downloadSvg(block.svg, toast)}>下载 SVG</OreButton>
        </div>
      </div>
      <div className="figure-canvas">
        <SvgImage src={src} alt="SVG 图形" />
      </div>
      {fullscreen && <SvgFullscreen src={src} onClose={() => setFullscreen(false)} />}
    </div>
  );
}

function SvgErrorBlock({ block, toast }) {  return (
    <div className="figure">
      <div className="figure-head">
        <div className="figure-title">
          <OreTag variant="warning" outlined>SVG</OreTag>
          <span className="figure-status status-error">无法渲染</span>
        </div>
        <div className="figure-actions">
          <OreButton variant="default" color="secondary"
                     onClick={() => copyText(block.svg, toast, 'SVG 源码已复制')}>复制源码</OreButton>
        </div>
      </div>
      <div className="figure-note figure-error">{block.reason || '这不是有效的 SVG'}</div>
      <pre className="figure-source">{block.svg}</pre>
    </div>
  );
}

function MathFigure({ item, toast, onSendToEditor }) {
  const [fullscreen, setFullscreen] = useState(false);
  const src = useMemo(() => (item.svg ? svgDataUrl(item.svg) : ''), [item.svg]);
  if (!item.svg) return null;
  return (
    <div className="figure math-figure">
      <div className="figure-head">
        <div className="figure-title">
          <OreTag variant="primary" outlined>MATH</OreTag>
          <span className="figure-status status-svg">本地编译</span>
          {item.id && <span className="artifact-id" title={item.id}>#{item.id}</span>}
          {item.title && <span className="math-title" title={item.title}>{item.title}</span>}
        </div>
        <div className="figure-actions">
          <OreButton variant="default" color="secondary"
                     onClick={() => copyText(item.tex || '', toast, 'LaTeX 源码已复制')}>复制源码</OreButton>
          <OreButton variant="default" color="secondary" onClick={() => setFullscreen(true)}>全屏</OreButton>
          <OreButton variant="default" color="secondary"
                     onClick={() => downloadSvg(item.svg, toast)}>下载 SVG</OreButton>
          {onSendToEditor && item.tex && (
            <OreButton variant="default" color="secondary"
                       onClick={() => onSendToEditor(item.tex)}>发送到编辑器</OreButton>
          )}
        </div>
      </div>
      <div className="figure-canvas">
        <SvgImage src={src} alt={item.title || '数学图形'} />
      </div>
      {fullscreen && <SvgFullscreen src={src} alt={item.title || '数学图形'} onClose={() => setFullscreen(false)} />}
    </div>
  );
}

function MathList({ items, toast, onSendToEditor }) {
  if (!Array.isArray(items) || !items.length) return null;
  return (
    <div className="math-list">
      {items.map((m) => <MathFigure key={m.id} item={m} toast={toast} onSendToEditor={onSendToEditor} />)}
    </div>
  );
}

function BlockView({ block, recompile, toast, svgId, onFix, onSendToEditor }) {
  switch (block.type) {
    case 'text':
      return <div className="md" dangerouslySetInnerHTML={{ __html: renderMarkdown(block.text) }} />;
    case 'code':
      return <CodeBlock code={block.code} lang={block.lang || block.language} toast={toast} />;
    case 'math':
      return <div className="math" dangerouslySetInnerHTML={{ __html: renderKatex(block.tex, block.display) }} />;
    case 'svg':
      return <SvgBlock block={block} toast={toast} id={svgId} />;
    case 'svg-error':
      return <SvgErrorBlock block={block} toast={toast} />;
    case 'latex':
      return <Figure block={block} recompile={recompile} toast={toast} onFix={onFix} onSendToEditor={onSendToEditor} />;
    default:
      return null;
  }
}

const TOOL_LABEL = {
  ask_user: '向用户提问',
  node_run: '运行 Node.js',
  fs_read: '读取文件',
  fs_write: '写入文件',
  fs_list: '列出文件',
  render_ui: '渲染页面界面',
  remember: '写入长期记忆',
  recall: '检索长期记忆',
};

function ToolCallCard({ tool }) {
  const [open, setOpen] = useState(false);
  const running = tool.status === 'running';
  const streaming = running && Boolean(tool.streaming);
  const error = tool.status === 'error';
  // 模型还在生成工具参数时自动展开，边生成边看
  useEffect(() => { if (streaming) setOpen(true); }, [streaming]);
  const argsText = useMemo(() => {
    if (tool.args !== undefined && !tool.streaming) {
      try { return JSON.stringify(tool.args, null, 2); } catch { /* ignore */ }
    }
    try { return JSON.stringify(JSON.parse(tool.arguments || '{}'), null, 2); } catch { return String(tool.arguments || ''); }
  }, [tool]);
  return (
    <div className={`tool-card${running ? ' is-running' : ''}${streaming ? ' is-streaming' : ''}${error ? ' is-error' : ''}`}>
      <button type="button" className="tool-head" onClick={() => setOpen((v) => !v)}>
        <span className="tool-icon">{running ? <OreSpinner /> : error ? <AlertTriangle size={15} /> : <Settings size={15} />}</span>
        <span className="tool-name">{tool.name}</span>
        <span className="tool-label">{TOOL_LABEL[tool.name] || '工具调用'}</span>
        <span className="tool-status">
          {streaming ? '生成参数…' : running ? '执行中…' : error ? '失败' : (tool.ms != null ? `${tool.ms} ms` : '完成')}
        </span>
        <span className="tool-chevron">{open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</span>
      </button>
      {open && (
        <div className="tool-body">
          <div className="tool-section-title">参数</div>
          <pre className="tool-pre">{argsText || (streaming ? '…' : '（无参数）')}</pre>
          {!running && (
            <>
              <div className="tool-section-title">结果</div>
              <pre className="tool-pre">{tool.result || '（无输出）'}</pre>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function ToolCalls({ tools }) {
  if (!Array.isArray(tools) || !tools.length) return null;
  return (
    <div className="tool-list">
      {tools.map((t) => <ToolCallCard key={t.id} tool={t} />)}
    </div>
  );
}

/** 历史工具调用被自动压缩后的提示（明细已删除） */
function CompactedTools({ note, hasTools }) {
  const count = Number(note?.count) || 0;
  if (!count || hasTools) return null;
  return <div className="tool-compacted">已压缩 {count} 次历史工具调用，仅保留最近轮次明细</div>;
}

function AskCard({ ask, onAnswer }) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  if (!ask) return null;
  const options = (Array.isArray(ask.options) ? ask.options : []).map((o, i) => {
    if (o && typeof o === 'object') {
      const label = o.label ?? o.text ?? o.title ?? o.name ?? o.value ?? '';
      return { key: `${i}-${String(label)}`, label: String(label), value: o.value != null ? String(o.value) : String(label) };
    }
    return { key: `${i}-${String(o)}`, label: String(o), value: String(o) };
  }).filter((o) => o.label);

  if (ask.answered) {
    return (
      <div className="ask-card ask-answered">
        已回答{ask.answer ? `：${String(ask.answer).slice(0, 500)}` : ''}
      </div>
    );
  }
  if (ask.timedOut) {
    return <div className="ask-card ask-answered">等待回答超时，可在新消息里继续</div>;
  }
  const submit = async (value) => {
    const answer = String(value || '').trim();
    if (!answer || sending) return;
    setSending(true);
    try {
      await onAnswer?.(answer);
    } finally {
      setSending(false);
    }
  };
  return (
    <div className="ask-card">
      <div className="ask-title">需要你确认{ask.id && <span className="artifact-id" title={ask.id}>#{ask.id}</span>}</div>
      {options.length > 0 && (
        <div className="ask-options">
          {options.map((o) => (
            <OreButton key={o.key} color="secondary" disabled={sending} onClick={() => submit(o.value)}>{o.label}</OreButton>
          ))}
        </div>
      )}
      <form className="ask-form" onSubmit={(e) => e.preventDefault()}>
        <input
          value={text}
          disabled={sending}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              // 移动端软键盘回车不触发提交
              if (window.matchMedia?.('(pointer: coarse)').matches) return;
              e.preventDefault();
              submit(text);
            }
          }}
          placeholder={sending ? '已提交，AI 正在继续…' : '输入回答…'}
        />
        <OreButton variant="hero" disabled={sending} onClick={() => submit(text)}>
          {sending ? '提交中…' : '发送'}
        </OreButton>
      </form>
    </div>
  );
}

function AttachmentList({ attachments }) {
  if (!attachments?.length) return null;
  return (
    <div className="msg-attachments">
      {attachments.map((a) => (
        <a key={a.id || a.file || a.url} className="msg-attachment" href={a.url} target="_blank" rel="noopener noreferrer">
          {a.type?.startsWith('image/')
            ? <img src={a.url} alt={a.name} loading="lazy" />
            : <span className="attach-icon"><FileText size={14} /></span>}
          <span>{a.name}</span>
        </a>
      ))}
    </div>
  );
}

/* 模型编写的交互界面：sandbox iframe + postMessage 回调 */
export function WidgetCard({ widget, theme, onCallback }) {
  const frameRef = useRef(null);
  const [status, setStatus] = useState(widget.status || 'active');
  const [height, setHeight] = useState(200);
  const [collapsed, setCollapsed] = useState(Boolean(widget.collapsed));
  const [reloadKey, setReloadKey] = useState(0);
  const keepOpenRef = useRef(false);

  useEffect(() => { setStatus(widget.status || 'active'); }, [widget.status, widget.id]);
  useEffect(() => { setCollapsed(Boolean(widget.collapsed)); }, [widget.collapsed, widget.id]);

  // 生命周期：折叠时暂停、展开时恢复；卸载时通知 widget 清理定时器
  useEffect(() => {
    const frame = frameRef.current;
    try {
      frame?.contentWindow?.postMessage({ __ore_lifecycle: true, action: 'visible', visible: !collapsed }, '*');
    } catch { /* ignore */ }
    return undefined;
  }, [collapsed]);

  useEffect(() => {
    const frame = frameRef.current;
    return () => {
      try {
        frame?.contentWindow?.postMessage({ __ore_lifecycle: true, action: 'destroy' }, '*');
      } catch { /* ignore */ }
    };
  }, []);

  useEffect(() => {
    const onMessage = (e) => {
      const d = e.data;
      if (!d || !d.__ore_widget) return;
      if (d.widgetId !== widget.id) return;
      if (frameRef.current && e.source !== frameRef.current.contentWindow) return;
      if (d.type === 'resize') {
        const h = Number(d.height);
        if (h > 0) setHeight(Math.max(80, Math.min(1600, Math.round(h))));
      } else if (d.type === 'config') {
        // 界面通过 ore.config({keepOpen:true}) 要求操作后保持展开
        keepOpenRef.current = Boolean(d.keepOpen);
        if (d.keepOpen) setCollapsed(false);
      } else if (d.type === 'callback') {
        setStatus('answered');
        if (!keepOpenRef.current && !d.keepOpen) setCollapsed(true);
        onCallback?.(widget, d.action, d.payload);
      } else if (d.type === 'error') {
        // 只更新本地状态；错误统一由 App 页面层上报，避免两条路径重复提交
        setStatus('error');
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [widget, onCallback]);

  const syncTheme = () => {
    frameRef.current?.contentWindow?.postMessage({ __ore_theme: theme, __ore_need_height: true }, '*');
    frameRef.current?.contentWindow?.postMessage({ __ore_lifecycle: true, action: 'visible', visible: !collapsed }, '*');
  };

  // 主题切换时同步给 iframe，避免必须手动点按钮
  useEffect(() => { syncTheme(); }, [theme]); // eslint-disable-line react-hooks/exhaustive-deps

  const statusText = status === 'answered' ? '已操作'
    : status === 'error' ? '脚本出错，已反馈 AI'
      : status === 'expired' ? '等待超时'
        : widget.mode === 'blocking' ? '等待你的操作…' : '可直接操作';

  return (
    <div className={`widget-card${collapsed ? ' is-collapsed' : ''}`}>
      <div className="widget-head">
        <div className="widget-title">
          <OreTag variant="primary" outlined>UI</OreTag>
          <span className="widget-name" title={widget.id}>{widget.title}</span>
          <span className="widget-id" title={`widget_id=${widget.id}`}>#{String(widget.id || '').slice(0, 8)}</span>
          <span className={`widget-status widget-status-${status}`}>{statusText}</span>
        </div>
        <div className="widget-actions">
          <span className="widget-mode">{widget.mode === 'blocking' ? '阻塞' : '非阻塞'}</span>
          <OreButton variant="default" color="secondary" onClick={() => setCollapsed((v) => !v)}>
            {collapsed ? '展开' : '收起'}
          </OreButton>
          <OreButton variant="default" color="secondary" onClick={() => setReloadKey((v) => v + 1)}><RefreshCw size={14} /> 刷新</OreButton>
        </div>
      </div>
      <div className={`widget-body${collapsed ? ' is-collapsed' : ''}`}>
        <iframe
          key={reloadKey}
          ref={frameRef}
          className="widget-frame"
          data-widget-id={widget.id}
          title={widget.title}
          sandbox="allow-scripts allow-downloads"
          srcDoc={widget.doc || ''}
          style={{ height: `${height}px` }}
          onLoad={syncTheme}
        />
      </div>
      {collapsed && (
        <div className="widget-collapsed-hint">
          {status === 'answered' ? '已操作，点击「展开」查看' : '已折叠，点击「展开」继续操作'}
        </div>
      )}
    </div>
  );
}

export function MessageContent({ content, reasoning = '', attachments = [], ask, onAnswer, streaming = false, toast, ui = [], math = [], svgs = [], onUiCallback, theme = 'dark', tools = [], toolsCompacted = null, onFix, onSendToEditor }) {
  const [blocks, setBlocks] = useState(() => cache.get(keyOf(content, false)) || null);
  const [force, setForce] = useState(0);
  const toastRef = useRef(toast);
  const reqRef = useRef(0);
  toastRef.current = toast;

  const load = useCallback(async () => {
    const req = ++reqRef.current;
    if (streaming) return;
    const key = keyOf(content, force > 0);
    if (force > 0) cache.delete(key); // 「重新编译」必须真打服务端，不能命中前端缓存
    const hit = cache.get(key);
    if (hit) { setBlocks(hit); return; }
    try {
      // 第一步只解析，不编译图形：文字/公式立即显示
      const initial = await parseMessage(content);
      if (req !== reqRef.current) return;
      setBlocks(initial);

      const jobs = new Map();
      initial.forEach((b, i) => {
        if (b.render?.kind !== 'pending') return;
        const list = jobs.get(b.tex) || [];
        list.push(i);
        jobs.set(b.tex, list);
      });
      if (!jobs.size) { remember(cache, key, initial); return; }

      // 第二步并行编译图形；相同源码只编译一次
      let current = initial;
      await Promise.all([...jobs.entries()].map(async ([tex, indexes]) => {
        let r;
        try { r = await renderSource(tex, force > 0); }
        catch (e) { r = { kind: 'error', error: e.message || '渲染失败', log: '' }; }
        if (req !== reqRef.current) return;
        current = current.map((b, i) => (indexes.includes(i) ? { ...b, render: r } : b));
        setBlocks(current);
      }));

      if (req === reqRef.current && !current.some((b) => b.render?.kind === 'error')) {
        remember(cache, key, current);
      }
    } catch (e) {
      if (req !== reqRef.current) return;
      setBlocks([{ type: 'text', text: String(content || '') }]);
      toastRef.current?.(e.message || '渲染失败，已显示源码');
    }
  }, [content, streaming, force]);

  useEffect(() => { load(); }, [load]);

  const recompile = useCallback(() => setForce((n) => n + 1), []);
  const html = useMemo(() => streamingHtml(content || ''), [content]);
  const widgetList = ui?.length ? (
    <div className="widget-list">
      {ui.map((w) => (
        <WidgetCard key={`${w.id}:${w.version || 1}`} widget={w} theme={theme} onCallback={onUiCallback} />
      ))}
    </div>
  ) : null;

  if (streaming) {
    return (
      <div className="msg-content">
        <AttachmentList attachments={attachments} />
        {reasoning && (
          <details className="reasoning" open={!content}>
            <summary>思考过程</summary>
            <pre>{reasoning}</pre>
          </details>
        )}
        {content && <div dangerouslySetInnerHTML={{ __html: html }} />}
        <ToolCalls tools={tools} />
        <CompactedTools note={toolsCompacted} hasTools={tools.length > 0} />
        <MathList items={math} toast={toast} onSendToEditor={onSendToEditor} />
        {widgetList}
        <div className="typing">
          <OreSpinner /> {content ? '正在生成…' : reasoning ? '正在思考…' : '正在生成…'}
        </div>
      </div>
    );
  }
  return (
    <div className="msg-content">
      <AttachmentList attachments={attachments} />
      {reasoning && (
        <details className="reasoning">
          <summary>思考过程</summary>
          <pre>{reasoning}</pre>
        </details>
      )}
      <ToolCalls tools={tools} />
      <CompactedTools note={toolsCompacted} hasTools={tools.length > 0} />
      {blocks === null ? (
        <div className="typing"><OreSpinner /> 正在排版公式与图形…</div>
      ) : (
        (() => {
          let svgIndex = 0;
          return blocks.map((b, i) => {
            const svgId = b.type === 'svg' ? (svgs[svgIndex++]?.id || '') : '';
            return <BlockView key={i} block={b} recompile={recompile} toast={toast} svgId={svgId} onFix={onFix} onSendToEditor={onSendToEditor} />;
          });
        })()
      )}
      <MathList items={math} toast={toast} onSendToEditor={onSendToEditor} />
      {widgetList}
      {ask && <AskCard ask={ask} onAnswer={(t) => onAnswer?.(ask, t)} />}
    </div>
  );
}

export function MessageRowBase({
  message, model, streaming = false, toast, onAskAnswer, onUiCallback, theme = 'dark',
  collapseLines = 0, onRegenerate, onEditResend, onFix, onSendToEditor, isLast = false,
  hasLaterUser = false,
}) {
  const isUser = message.role === 'user';
  const ask = message.ask && hasLaterUser && !message.ask.answered
    ? { ...message.ask, answered: true }
    : message.ask;
  const [expanded, setExpanded] = useState(false);
  const [overflowing, setOverflowing] = useState(false);
  const [limitPx, setLimitPx] = useState(null);
  const bodyRef = useRef(null);
  const userLines = Math.max(0, Number(collapseLines) || 0);
  const artifactCount = (message.math?.length || 0) + (message.svgs?.length || 0) + (message.ui?.length || 0);
  const longAssistant = !isUser && !streaming
    && (String(message.content || '').length > 1600 || artifactCount >= 2);
  const collapsible = !streaming && !ask
    && ((isUser && userLines > 0) || longAssistant);
  // 长推导默认折叠成摘要；用户消息沿用设置里的行数
  const lines = isUser ? userLines : 12;

  useEffect(() => {
    if (!collapsible) { setOverflowing(false); return undefined; }
    const el = bodyRef.current;
    if (!el) return undefined;
    const measure = () => {
      const lh = parseFloat(getComputedStyle(el).lineHeight) || 24;
      const limit = Math.round(lh * lines);
      setLimitPx(limit);
      setOverflowing(el.scrollHeight > limit + 8);
    };
    measure();
    // 消息内容是异步排版出来的，插入块后需要重新测量
    const mo = new MutationObserver(() => requestAnimationFrame(measure));
    mo.observe(el, { childList: true, subtree: true, characterData: true });
    window.addEventListener('resize', measure);
    return () => { mo.disconnect(); window.removeEventListener('resize', measure); };
  }, [collapsible, lines]);

  const collapsed = collapsible && overflowing && !expanded;
  const canCopy = !streaming && Boolean(String(message.content || '').trim());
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
          {message.interrupted && <span className="msg-interrupted">已中断</span>}
          <span className="msg-time">{time}</span>
        </div>
        <div ref={bodyRef}
             className={`msg-body${collapsed ? ' is-collapsed' : ''}`}
             style={collapsed ? { maxHeight: limitPx ? `${limitPx}px` : `calc(${lines} * 1.75em)` } : undefined}>
          <MessageContent content={message.content || ''} reasoning={message.reasoning || ''}
                          attachments={message.attachments || []} ask={ask}
                          onAnswer={onAskAnswer} streaming={streaming} toast={toast}
                          ui={message.ui || []} onUiCallback={onUiCallback} theme={theme}
                          math={message.math || []} svgs={message.svgs || []} tools={message.tools || []}
                          toolsCompacted={message.toolsCompacted || null}
                          onFix={onFix} onSendToEditor={onSendToEditor} />
        </div>
        {collapsed && (
          <button className="collapse-summary" onClick={() => setExpanded(true)}>
            {isUser ? '已折叠，点击展开' : `已折叠${artifactCount ? ` · 含 ${artifactCount} 张图` : ''} · 点击展开`}
          </button>
        )}
        {!streaming && (
          <div className="msg-actions">
            {canCopy && (
              <button onClick={() => copyText(message.content || '', toast, '已复制')}>复制</button>
            )}
            {!isUser && onRegenerate && (
              <button onClick={() => onRegenerate(message, isLast)}>重新生成</button>
            )}
            {isUser && onEditResend && (
              <button onClick={() => onEditResend(message)}>编辑重发</button>
            )}
            {collapsible && overflowing && (
              <button onClick={() => setExpanded((v) => !v)}>{expanded ? '折叠' : '展开全部'}</button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export const MessageRow = React.memo(MessageRowBase);


