import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { listArtifacts } from '../api.js';
import { SvgFullscreen, svgDataUrl } from './Message.jsx';
import { OreButton, OreSpinner, OreTag } from './Ore.jsx';
import { Cpu, LayoutPanelTop, Maximize2, Minimize2, RefreshCw, X } from 'lucide-react';

const KIND_LABEL = {
  formula: '公式',
  tikz: 'TikZ',
  plot: '函数图',
  svg: 'SVG',
  ui: '界面',
  job: '任务',
  file: '文件',
};

const FILTERS = ['formula', 'tikz', 'plot', 'svg', 'file', 'ui', 'job'];

function formatSize(n) {
  const size = Number(n) || 0;
  if (!size) return '';
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / 1024 / 1024).toFixed(1)} MB`;
}

function downloadText(text, filename, mime = 'text/plain') {
  const blob = new Blob([text], { type: `${mime};charset=utf-8` });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function downloadUrl(url, filename) {
  const a = document.createElement('a');
  a.href = url;
  a.download = filename || '';
  a.target = '_blank';
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
}

function copyText(text, toast, message = '已复制源码') {
  navigator.clipboard?.writeText(text).then(
    () => toast?.(message),
    () => toast?.('复制失败，请手动选择'),
  );
}

function sourceText(item) {
  if (!item?.source) return '';
  return item.source.tex || item.source.svg || item.source.code || '';
}

function previewUrl(item) {
  if (item?.preview?.svg) return svgDataUrl(item.preview.svg);
  if (item?.preview?.url) return item.preview.url;
  return '';
}

function FileBadge({ ext }) {
  return <span className="artifact-file-ext">{(ext || 'file').toUpperCase().slice(0, 5)}</span>;
}

function ArtifactThumb({ item }) {
  const src = previewUrl(item);
  if (src) {
    return <img className="artifact-thumb-img" src={src} alt={item.title} loading="lazy" />;
  }
  if (item.kind === 'file') {
    return (
      <div className="artifact-thumb-ph artifact-file-thumb">
        <FileBadge ext={item.meta?.ext} />
        <span className="artifact-file-size">{formatSize(item.meta?.size)}</span>
      </div>
    );
  }
  if (item.kind === 'job') return <div className="artifact-thumb-ph"><Cpu size={18} /> 任务</div>;
  if (item.kind === 'ui') return <div className="artifact-thumb-ph"><LayoutPanelTop size={18} /> 界面</div>;
  return <div className="artifact-thumb-ph">LaTeX</div>;
}

function FileInfo({ item, toast }) {
  return (
    <div className="artifact-file-info">
      <div className="artifact-file-head">
        <FileBadge ext={item.meta?.ext} />
        <div className="artifact-file-title">
          <div>{item.source?.name || item.title}</div>
          <div className="artifact-file-sub">
            {item.meta?.mime || '未知类型'}
            {formatSize(item.meta?.size) ? ` · ${formatSize(item.meta.size)}` : ''}
          </div>
        </div>
      </div>
      {item.source?.url && (
        <div className="artifact-file-path">
          <code>{item.source.url}</code>
          <button className="artifact-copy-path" onClick={() => copyText(item.source.url, toast, '已复制路径')}>
            复制路径
          </button>
        </div>
      )}
    </div>
  );
}

function ArtifactDetail({ item, onClose, onInsert, onSendToEditor, onOpenFile, toast }) {
  const [fullscreen, setFullscreen] = useState(false);
  const src = previewUrl(item);
  const text = sourceText(item);
  const isFile = item?.kind === 'file';
  const fileUrl = item?.source?.url || '';

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  if (!item) return null;
  return createPortal(
    <div className="mask artifact-mask" onClick={onClose}>
      <div className="artifact-detail" onClick={(e) => e.stopPropagation()}>
        <div className="artifact-detail-head">
          <div className="artifact-detail-title">
            <OreTag variant="primary" outlined>{KIND_LABEL[item.kind] || item.type}</OreTag>
            <span title={item.title}>{item.title}</span>
            <span className="artifact-id">#{item.id}</span>
          </div>
          <button className="artifact-close" onClick={onClose} aria-label="关闭">×</button>
        </div>
        {src ? (
          <div className="artifact-detail-preview">
            <img src={src} alt={item.title} onClick={() => setFullscreen(true)} />
          </div>
        ) : isFile ? (
          <FileInfo item={item} toast={toast} />
        ) : (
          <div className="artifact-detail-empty">该产物没有可预览的图形</div>
        )}
        {isFile && src && <FileInfo item={item} toast={toast} />}
        <div className="artifact-detail-actions">
          {src && (
            <>
              <OreButton color="secondary" onClick={() => setFullscreen(true)}>全屏</OreButton>
              <OreButton color="secondary"
                          onClick={() => (item.preview?.svg
                            ? downloadText(item.preview.svg, `${item.id}.svg`, 'image/svg+xml')
                            : downloadUrl(fileUrl, item.source?.name || item.title))}>
                下载
              </OreButton>
            </>
          )}
          {isFile && fileUrl && (
            <>
              <OreButton color="secondary"
                         onClick={() => {
                           const desc = {
                             path: item.meta?.path || item.source?.file || '',
                             url: (item.meta?.path || item.source?.file) ? '' : fileUrl,
                             name: item.source?.name || item.title,
                             mime: item.meta?.mime || item.source?.mime || '',
                             size: item.meta?.size || item.source?.size || 0,
                           };
                           if (onOpenFile) onOpenFile(desc);
                           else window.open(fileUrl, '_blank', 'noopener');
                         }}>
                查看文件
              </OreButton>
              <OreButton color="secondary" onClick={() => downloadUrl(fileUrl, item.source?.name || item.title)}>
                下载文件
              </OreButton>
            </>
          )}
          {text && (
            <OreButton color="secondary" onClick={() => copyText(text, toast)}>复制源码</OreButton>
          )}
          {item.source?.tex && onSendToEditor && (
            <OreButton color="secondary" onClick={() => { onSendToEditor(item.source.tex); onClose(); }}>发送到编辑器</OreButton>
          )}
          <OreButton variant="hero" onClick={() => { onInsert(item); onClose(); }}>重新插入对话</OreButton>
        </div>
        {text && <pre className="artifact-source">{text}</pre>}
      </div>
      {fullscreen && <SvgFullscreen src={src} alt={item.title} onClose={() => setFullscreen(false)} />}
    </div>,
    document.body,
  );
}

export function ArtifactsPanel({ conversationId, onInsert, onSendToEditor, onOpenFile, toast, fullscreen = false, onToggleFullscreen }) {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(false);
  const [filter, setFilter] = useState('all');
  const [active, setActive] = useState(null);

  const load = useCallback(async () => {
    if (!conversationId) { setItems([]); return; }
    setLoading(true);
    try {
      const data = await listArtifacts(conversationId);
      setItems(Array.isArray(data?.artifacts) ? data.artifacts : []);
    } catch (e) {
      toast?.(e.message || '读取产物失败');
    } finally {
      setLoading(false);
    }
  }, [conversationId, toast]);

  useEffect(() => { void load(); }, [load]);

  // 全屏时按 Esc 退出
  useEffect(() => {
    if (!fullscreen) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') onToggleFullscreen?.(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [fullscreen, onToggleFullscreen]);

  const kinds = useMemo(() => {
    const set = new Set(items.map((i) => i.kind));
    return ['all', ...FILTERS.filter((k) => set.has(k))];
  }, [items]);

  const shown = filter === 'all' ? items : items.filter((i) => i.kind === filter);

  const exportJson = () => {
    const payload = {
      conversationId,
      generatedAt: new Date().toISOString(),
      count: items.length,
      artifacts: items,
    };
    downloadText(JSON.stringify(payload, null, 2), `artifacts-${conversationId || 'session'}.json`, 'application/json');
    toast?.('产物 JSON 已导出');
  };

  return (
    <div className={`artifacts-panel${fullscreen ? ' is-fullscreen' : ''}`}>
      <div className="artifacts-toolbar">
        <div className="artifacts-filters">
          {kinds.map((k) => (
            <button key={k} className={`artifact-filter${filter === k ? ' active' : ''}`} onClick={() => setFilter(k)}>
              {k === 'all' ? '全部' : (KIND_LABEL[k] || k)}
            </button>
          ))}
        </div>
        <div className="artifacts-tools">
          <button className="artifact-icon-btn" title="刷新" onClick={() => void load()}><RefreshCw size={15} /></button>
          <button className="artifact-icon-btn" title="导出 JSON" onClick={exportJson}>JSON</button>
          <button className="artifact-icon-btn" title={fullscreen ? '退出全屏 (Esc)' : '全屏查看'}
                  onClick={() => onToggleFullscreen?.()}>
            {fullscreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
          </button>
          {fullscreen && (
            <button className="artifact-icon-btn" title="关闭全屏" onClick={() => onToggleFullscreen?.()}><X size={15} /></button>
          )}
        </div>
      </div>
      {loading && !items.length ? (
        <div className="artifacts-empty"><OreSpinner /> 正在读取产物…</div>
      ) : !shown.length ? (
        <div className="artifacts-empty">本会话还没有可展示的产物</div>
      ) : (
        <div className="artifacts-grid">
          {shown.map((item) => (
            <button key={item.id} className={`artifact-card${item.kind === 'file' ? ' artifact-card-file' : ''}`}
                    onClick={() => setActive(item)} title={item.title}>
              <div className={`artifact-thumb artifact-thumb-${item.kind}`}>
                <ArtifactThumb item={item} />
              </div>
              <div className="artifact-card-meta">
                <span className="artifact-kind">{KIND_LABEL[item.kind] || item.type}</span>
                <span className="artifact-card-title">{item.title}</span>
                {item.kind === 'file' && (
                  <span className="artifact-card-sub">
                    {formatSize(item.meta?.size) || item.meta?.mime || '文件'}
                  </span>
                )}
              </div>
            </button>
          ))}
        </div>
      )}
      <div className="artifacts-foot">
        数据接口 <code>/api/conversations/:id/artifacts</code>
      </div>
      {active && (
        <ArtifactDetail item={active} onClose={() => setActive(null)}
                        onInsert={onInsert} onSendToEditor={onSendToEditor} onOpenFile={onOpenFile} toast={toast} />
      )}
    </div>
  );
}
