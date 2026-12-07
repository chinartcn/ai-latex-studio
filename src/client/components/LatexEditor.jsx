import React, { useCallback, useEffect, useRef, useState } from 'react';
import { renderSource } from '../api.js';
import { SvgFullscreen, SvgImage, svgDataUrl } from './Message.jsx';
import { OreButton, OreSpinner, OreTag } from './Ore.jsx';
import { Play } from 'lucide-react';

const STORAGE_KEY = 'ailatex-editor-source';
const HISTORY_KEY = 'ailatex-editor-history';
const HISTORY_LIMIT = 30;

function loadHistory() {
  try {
    const list = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]');
    return Array.isArray(list) ? list.filter((h) => h && typeof h.source === 'string') : [];
  } catch {
    return [];
  }
}

const SAMPLE_TIKZ = String.raw`\begin{tikzpicture}[node distance=1.8cm, >=stealth]
  \node[draw, rounded corners, fill=blue!10, minimum width=2.4cm] (in) {Input};
  \node[draw, rounded corners, fill=orange!15, right=of in, minimum width=2.4cm] (att) {Attention};
  \node[draw, rounded corners, fill=green!12, right=of att, minimum width=2.4cm] (out) {Output};
  \draw[->, thick] (in) -- node[above, font=\small] {tokens} (att);
  \draw[->, thick] (att) -- node[above, font=\small] {context} (out);
\end{tikzpicture}`;

const SAMPLE_NN = String.raw`\begin{neuralnetwork}[height=4]
  \inputlayer[count=3, bias=false, title=Input]
  \hiddenlayer[count=4, bias=false, title=Hidden]
  \linklayers
  \outputlayer[count=2, title=Output]
  \linklayers
\end{neuralnetwork}`;

const SAMPLE_PLOT = String.raw`\begin{tikzpicture}
  \begin{axis}[
    width=8cm, height=5.5cm,
    xlabel=$x$, ylabel=$y$,
    grid=major, legend pos=north west,
    domain=-3:3, samples=100
  ]
    \addplot[thick, blue] {x^2};
    \addplot[thick, red, dashed] {2*x + 1};
    \legend{$y=x^2$, $y=2x+1$}
  \end{axis}
\end{tikzpicture}`;

const SAMPLES = [
  { label: 'TikZ 流程', value: SAMPLE_TIKZ },
  { label: '神经网络', value: SAMPLE_NN },
  { label: '函数图像', value: SAMPLE_PLOT },
];

function downloadSvg(svg) {
  const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `latex-${Date.now()}.svg`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export function LatexEditor({ open, onClose, toast, split = false, initialSource = '', onToggleSplit }) {
  const [source, setSource] = useState(() => localStorage.getItem(STORAGE_KEY) || SAMPLE_TIKZ);
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [elapsed, setElapsed] = useState(null);
  const [compiledSource, setCompiledSource] = useState('');
  const [history, setHistory] = useState(loadHistory);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const inputRef = useRef(null);

  const rememberHistory = useCallback((src) => {
    setHistory((prev) => {
      const next = [
        { id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, at: Date.now(), source: src },
        ...prev.filter((h) => h.source !== src),
      ].slice(0, HISTORY_LIMIT);
      try { localStorage.setItem(HISTORY_KEY, JSON.stringify(next)); } catch { /* ignore quota */ }
      return next;
    });
  }, []);

  const clearHistory = useCallback(() => {
    setHistory([]);
    setHistoryOpen(false);
    localStorage.removeItem(HISTORY_KEY);
  }, []);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, source);
  }, [source]);

  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => inputRef.current?.focus(), 50);
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => { clearTimeout(t); window.removeEventListener('keydown', onKey); };
  }, [open, onClose]);

  // 从消息里「发送到编辑器」时载入对应源码
  useEffect(() => {
    if (!open || !initialSource) return;
    setSource(initialSource);
    setResult(null);
    setCompiledSource('');
  }, [open, initialSource]);

  const compile = useCallback(async () => {
    if (busy) return;
    const src = source.trim();
    if (!src) { toast?.('请先输入 LaTeX 源码'); return; }
    setBusy(true);
    setElapsed(null);
    const t0 = performance.now();
    try {
      const data = await renderSource(src, false);
      setResult(data);
      setCompiledSource(src);
      setElapsed(Math.round(performance.now() - t0));
      if (data.kind === 'svg') rememberHistory(src);
      else if (data.kind === 'error') toast?.('编译失败，查看输出面板日志');
      else if (data.kind === 'unavailable') toast?.(data.reason || 'TeX 引擎不可用');
    } catch (e) {
      setResult({ kind: 'error', error: e.message || String(e), log: '' });
      toast?.(e.message || '编译请求失败');
    } finally {
      setBusy(false);
    }
  }, [busy, source, toast, rememberHistory]);

  // 分屏模式下源码停止输入 900ms 自动编译预览
  useEffect(() => {
    if (!open || !split) return undefined;
    const src = source.trim();
    if (!src || src === compiledSource) return undefined;
    const t = setTimeout(() => { if (!busy) void compile(); }, 900);
    return () => clearTimeout(t);
  }, [open, split, source, compiledSource, busy, compile]);

  if (!open) return null;

  const copyError = () => {
    const text = [result?.error || result?.reason, result?.log].filter(Boolean).join('\n\n');
    navigator.clipboard?.writeText(text).then(
      () => toast?.('报错已复制'),
      () => toast?.('复制失败，请手动选择'),
    );
  };
  const dirty = result && compiledSource !== source.trim();
  const status = result?.kind === 'svg'
    ? ['编译成功', 'informative']
    : result?.kind === 'error'
      ? ['编译失败', 'notice']
      : result?.kind === 'unavailable'
        ? ['TeX 不可用', 'warning']
        : ['等待编译', 'secondary'];

  return (
    <div className={split ? 'editor-split-wrap' : 'mask'} onClick={split ? undefined : onClose}>
      <div className={split ? 'editor-modal editor-split' : 'editor-modal'} onClick={(e) => e.stopPropagation()}>
        <div className="editor-head">
          <div>
            <div className="panel-kicker">MANUAL LATEX</div>
            <h2>LaTeX 编辑器</h2>
          </div>
          <div className="editor-head-actions">
            <OreTag variant={status[1]} outlined>{status[0]}</OreTag>
            {onToggleSplit && (
              <OreButton color="secondary" onClick={onToggleSplit} title="在弹窗与左右分屏之间切换">
                {split ? '弹窗模式' : '分屏'}
              </OreButton>
            )}
            <OreButton variant="hero" onClick={compile} loading={busy} disabled={busy}>
              {busy ? '编译中…' : <><Play size={13} fill="currentColor" /> 编译</>}
            </OreButton>
            <OreButton color="secondary" onClick={onClose}>关闭</OreButton>
          </div>
        </div>

        <div className="editor-body">
          <section className="editor-pane">
            <div className="editor-toolbar">
              <span>源码 · <kbd>Ctrl/⌘</kbd> + <kbd>Enter</kbd> 编译</span>
              <div className="editor-samples">
                <OreButton color="secondary" onClick={() => setHistoryOpen((v) => !v)}>
                  历史 {history.length ? `(${history.length})` : ''}
                </OreButton>
                {SAMPLES.map((s) => (
                  <OreButton key={s.label} color="secondary"
                             onClick={() => { setSource(s.value); setResult(null); }}>
                    {s.label}
                  </OreButton>
                ))}
              </div>
            </div>
            {historyOpen && (
              <div className="editor-history">
                <div className="editor-history-head">
                  <span>编译历史 · 点击可载入源码</span>
                  {history.length > 0 && <button onClick={clearHistory}>清空</button>}
                </div>
                {history.length ? history.map((h, i) => (
                  <button key={h.id || `${h.at}-${i}`} className="editor-history-item"
                          onClick={() => { setSource(h.source); setResult(null); setHistoryOpen(false); }}>
                    <span className="editor-history-time">
                      {new Date(h.at).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })}
                    </span>
                    <span className="editor-history-preview">{h.source.replace(/\s+/g, ' ').slice(0, 90)}</span>
                  </button>
                )) : (
                  <div className="editor-history-empty">还没有编译成功的记录</div>
                )}
              </div>
            )}
            <textarea
              ref={inputRef}
              className="editor-input"
              spellCheck={false}
              value={source}
              placeholder="粘贴 LaTeX 片段或完整文档，例如 \begin{tikzpicture}…"
              onChange={(e) => setSource(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); compile(); }
              }}
            />
            <div className="editor-foot">
              只写片段即可，服务端会自动补 standalone 导言；也支持完整文档。公式、TikZ、pgfplots、neuralnetwork 均可。
            </div>
          </section>

          <section className="editor-preview">
            <div className="editor-toolbar">
              <span>
                输出
                {elapsed != null && !busy && <span className="muted"> · {elapsed} ms</span>}
                {dirty && <span className="editor-dirty"> · 源码已修改，尚未编译</span>}
              </span>
              {result?.kind === 'svg' && (
                <>
                  <OreButton color="secondary" onClick={() => setFullscreen(true)}>全屏</OreButton>
                  <OreButton color="secondary" onClick={() => { downloadSvg(result.svg); toast?.('SVG 已下载'); }}>
                    下载 SVG
                  </OreButton>
                </>
              )}
            </div>
            <div className="editor-output">
              {busy ? (
                <div className="editor-empty"><OreSpinner /> 正在编译，首次可能需要几十秒…</div>
              ) : !result ? (
                <div className="editor-empty">点击「编译」查看输出</div>
              ) : result.kind === 'svg' ? (
                <SvgImage src={svgDataUrl(result.svg)} alt="编译输出" className="editor-svg-img" />
              ) : (
                <div className="editor-error">
                  <div className="editor-error-title">
                    <span>{result.kind === 'unavailable' ? 'TeX 引擎不可用' : '编译失败'}</span>
                    <OreButton color="secondary" onClick={copyError}>复制报错</OreButton>
                  </div>
                  <p>{result.reason || result.error || '未知错误'}</p>
                  {result.log && <pre className="figure-source figure-log">{result.log}</pre>}
                </div>
              )}
            </div>
          </section>
        </div>
        {fullscreen && result?.kind === 'svg' && (
          <SvgFullscreen src={svgDataUrl(result.svg)} alt="编译输出" onClose={() => setFullscreen(false)} />
        )}
      </div>
    </div>
  );
}
