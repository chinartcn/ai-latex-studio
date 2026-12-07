import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { renderMarkdown } from '../markdown.js';
import { runWorkspaceFile } from '../api.js';
import { OreButton, OreTag } from './Ore.jsx';

const TEXT_EXT = new Set([
  'md', 'markdown', 'txt', 'text', 'log', 'json', 'jsonc', 'csv', 'tsv', 'html', 'htm',
  'js', 'mjs', 'cjs', 'ts', 'jsx', 'tsx', 'css', 'scss', 'less', 'xml', 'svg',
  'yml', 'yaml', 'toml', 'ini', 'conf', 'env', 'py', 'rb', 'go', 'rs', 'java', 'c', 'h',
  'cpp', 'hpp', 'sh', 'bash', 'zsh', 'ps1', 'bat', 'tex', 'math', 'canvas',
  'gitignore', 'dockerfile',
]);

const IMAGE_EXT = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'ico']);

function extOf(name) {
  const s = String(name || '');
  const i = s.lastIndexOf('.');
  return i > 0 ? s.slice(i + 1).toLowerCase() : '';
}

function formatSize(n) {
  const size = Number(n) || 0;
  if (!size) return '';
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / 1024 / 1024).toFixed(1)} MB`;
}

function downloadBlob(content, name, mime) {
  const blob = content instanceof Blob ? content : new Blob([content], { type: mime || 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name || 'download';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function TexResult({ render }) {
  if (!render) return null;
  if (render.kind === 'svg') {
    return <div className="file-run-tex" dangerouslySetInnerHTML={{ __html: render.svg }} />;
  }
  if (render.kind === 'error') {
    return (
      <div className="file-run-error">
        <div className="file-viewer-hint is-error">{render.error || 'LaTeX 编译失败'}</div>
        {render.log ? <pre className="file-viewer-text is-log">{render.log}</pre> : null}
      </div>
    );
  }
  if (render.kind === 'unavailable') {
    return <div className="file-viewer-hint">{render.reason || '本地 TeX 引擎不可用'}</div>;
  }
  return <div className="file-viewer-hint">没有可显示的内容</div>;
}

function MathResult({ data }) {
  const vars = data?.variables && typeof data.variables === 'object' && !Array.isArray(data.variables)
    ? Object.entries(data.variables)
    : [];
  const exports = Array.isArray(data?.exports) ? data.exports : [];
  return (
    <div className="file-run-math">
      {data?.svg ? <div className="file-run-tex" dangerouslySetInnerHTML={{ __html: data.svg }} /> : null}
      {data?.output ? <pre className="file-viewer-text">{data.output}</pre> : null}
      {data?.lastLabel ? <div className="file-run-meta">最后结果：{data.lastLabel}</div> : null}
      {vars.length > 0 && (
        <div className="file-run-vars">
          {vars.map(([k, v]) => (
            <span className="file-run-var" key={k}>
              <code>{k}</code> = {typeof v === 'object' ? JSON.stringify(v) : String(v)}
            </span>
          ))}
        </div>
      )}
      {exports.length > 0 && (
        <div className="file-run-meta">导出函数：{exports.join(' / ')}</div>
      )}
      {!data?.svg && !data?.output && !vars.length && !exports.length && (
        <div className="file-viewer-hint">脚本执行完成，没有输出</div>
      )}
    </div>
  );
}

function RunResult({ data }) {
  if (!data) return null;
  if (data.kind === 'canvas') {
    return (
      <div className="file-run-canvas">
        <img src={data.image} alt="canvas" />
        <div className="file-run-meta">
          {data.canvas?.width}×{data.canvas?.height} · {data.canvas?.ops} 个操作
        </div>
      </div>
    );
  }
  if (data.kind === 'math') return <MathResult data={data} />;
  if (data.kind === 'tex') return <TexResult render={data.render} />;
  return <div className="file-viewer-hint">未知的运行结果</div>;
}

/**
 * 通用文件查看面板：文本 / Markdown / SVG / 图片直接渲染，二进制提示下载。
 * .canvas / .math / .tex 会调用服务端运行并展示结果。
 * file: { path?, url?, content?, name?, mime?, size? }
 */
export function FileViewer({ file, onClose, toast }) {
  const [text, setText] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [run, setRun] = useState({ status: 'idle', data: null, error: '' });
  const [showSource, setShowSource] = useState(false);
  const aliveRef = useRef(true);

  const ext = extOf(file?.name || file?.path);
  const mime = String(file?.mime || '');
  const isSvg = ext === 'svg' || /^image\/svg\+xml/i.test(mime);
  const isImage = !isSvg && (IMAGE_EXT.has(ext) || /^image\//i.test(mime));
  const isMarkdown = ext === 'md' || ext === 'markdown' || /^text\/markdown/i.test(mime);
  const isCanvas = ext === 'canvas';
  const isMath = ext === 'math';
  const isTex = ext === 'tex' || ext === 'latex';
  const runnable = isCanvas || isMath || isTex;
  const isText = isSvg || isMarkdown || TEXT_EXT.has(ext) || /^text\//i.test(mime)
    || /(json|javascript|xml|yaml|x-sh|x-python|typescript)/i.test(mime);
  const isBinary = !isText && !isImage;

  const target = file?.path
    ? `/api/workspace/raw?path=${encodeURIComponent(file.path)}`
    : (file?.url || '');

  useEffect(() => {
    aliveRef.current = true;
    setText('');
    setError('');
    if (!file) return () => { aliveRef.current = false; };
    if (file.content != null) {
      setText(String(file.content));
      return () => { aliveRef.current = false; };
    }
    if (!isText) return () => { aliveRef.current = false; };
    if (!target) {
      setError('没有可读取的文件地址');
      return () => { aliveRef.current = false; };
    }
    setLoading(true);
    fetch(target, { cache: 'no-store' })
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.text();
      })
      .then((t) => { if (aliveRef.current) setText(t); })
      .catch((e) => { if (aliveRef.current) setError(e.message || '读取失败'); })
      .finally(() => { if (aliveRef.current) setLoading(false); });
    return () => { aliveRef.current = false; };
  }, [file, isText, target]);

  const close = useCallback(() => onClose?.(), [onClose]);

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [close]);

  const html = useMemo(() => (isMarkdown ? renderMarkdown(text) : ''), [isMarkdown, text]);

  const runFile = useCallback(async (force = false) => {
    const p = file?.path;
    if (!p) return;
    setRun({ status: 'loading', data: null, error: '' });
    try {
      const data = await runWorkspaceFile(p, force);
      if (aliveRef.current) setRun({ status: 'done', data, error: '' });
    } catch (e) {
      if (aliveRef.current) setRun({ status: 'error', data: null, error: e?.message || '运行失败' });
    }
  }, [file?.path]);

  useEffect(() => {
    setRun({ status: 'idle', data: null, error: '' });
    setShowSource(false);
    if (runnable && file?.path) void runFile(false);
  }, [file?.path, runnable, runFile]);

  if (!file) return null;

  const save = () => {
    if (file.content != null && !target) {
      downloadBlob(file.content, file.name || `file.${ext || 'txt'}`, mime || 'text/plain;charset=utf-8');
      return;
    }
    const a = document.createElement('a');
    a.href = target;
    a.download = file.name || '';
    a.target = '_blank';
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const copy = () => {
    const content = text;
    if (!content) { toast?.('没有可复制的内容'); return; }
    navigator.clipboard?.writeText(content).then(
      () => toast?.('已复制文件内容'),
      () => toast?.('复制失败，请手动选择'),
    );
  };

  return createPortal(
    <div className="mask file-viewer-mask" onClick={close}>
      <div className="file-viewer" onClick={(e) => e.stopPropagation()}>
        <div className="file-viewer-head">
          <div className="file-viewer-title">
            <OreTag variant="primary" outlined>{ext ? ext.toUpperCase() : 'FILE'}</OreTag>
            <span className="file-viewer-name" title={file.name || file.path}>{file.name || file.path || '文件'}</span>
            {formatSize(file.size) && <span className="file-viewer-size">{formatSize(file.size)}</span>}
          </div>
          <button className="artifact-close" onClick={close} aria-label="关闭">×</button>
        </div>
        <div className="file-viewer-body">
          {runnable ? (
            <div className="file-run">
              <div className="file-run-toolbar">
                <div className="file-run-status">
                  {run.status === 'loading' && '正在运行…'}
                  {run.status === 'error' && <span className="is-error">{run.error}</span>}
                  {run.status === 'done' && `已运行 ${file.name || file.path}`}
                </div>
                <div className="file-run-actions">
                  <button className="file-run-btn" disabled={run.status === 'loading'}
                          onClick={() => void runFile(true)}>重新运行</button>
                  <button className="file-run-btn" onClick={() => setShowSource((v) => !v)}>
                    {showSource ? '查看结果' : '查看源码'}
                  </button>
                </div>
              </div>
              <div className="file-run-body">
                {showSource ? (
                  <pre className="file-viewer-text">{text}</pre>
                ) : run.status === 'loading' ? (
                  <div className="file-viewer-hint">正在运行…</div>
                ) : run.status === 'error' ? (
                  <div className="file-viewer-hint is-error">{run.error}</div>
                ) : run.data ? (
                  <RunResult data={run.data} />
                ) : (
                  <pre className="file-viewer-text">{text}</pre>
                )}
              </div>
            </div>
          ) : loading ? (
            <div className="file-viewer-hint">正在读取文件…</div>
          ) : error ? (
            <div className="file-viewer-hint is-error">{error}</div>
          ) : isImage ? (
            <div className="file-viewer-image">
              <img src={target} alt={file.name || '图片'} />
            </div>
          ) : isSvg ? (
            <div className="file-viewer-image">
              <img src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(text || file.content || '')}`} alt={file.name || 'SVG'} />
            </div>
          ) : isMarkdown ? (
            <div className="md file-viewer-md" dangerouslySetInnerHTML={{ __html: html }} />
          ) : isBinary ? (
            <div className="file-viewer-hint">
              这是二进制文件（{mime || ext.toUpperCase() || '未知类型'}），无法以文本查看，请下载后打开。
            </div>
          ) : (
            <pre className="file-viewer-text">{text}</pre>
          )}
        </div>
        <div className="file-viewer-actions">
          {(file.path || file.url) && <OreButton color="secondary" onClick={save}>下载</OreButton>}
          {isText && <OreButton color="secondary" onClick={copy}>复制内容</OreButton>}
          {runnable && (
            <OreButton variant="hero" onClick={() => void runFile(true)} disabled={run.status === 'loading'}>
              重新运行
            </OreButton>
          )}
          <OreButton variant="hero" onClick={close}>关闭</OreButton>
        </div>
      </div>
    </div>,
    document.body,
  );
}
