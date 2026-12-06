import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { listArtifacts } from '../api.js';
import { SvgFullscreen, svgDataUrl } from './Message.jsx';
import { OreButton, OreSpinner, OreTag } from './Ore.jsx';

const KIND_LABEL = {
  formula: '公式',
  tikz: 'TikZ',
  plot: '函数图',
  svg: 'SVG',
  ui: '界面',
  job: '任务',
};

function downloadText(text, filename, mime = 'text/plain') {
  const blob = new Blob([text], { type: `${mime};charset=utf-8` });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function copyText(text, toast) {
  navigator.clipboard?.writeText(text).then(
    () => toast?.('已复制源码'),
    () => toast?.('复制失败，请手动选择'),
  );
}

function sourceText(item) {
  if (!item?.source) return '';
  return item.source.tex || item.source.svg || item.source.code || '';
}

function ArtifactThumb({ item }) {
  if (item.preview?.svg) {
    return <img className="artifact-thumb-img" src={svgDataUrl(item.preview.svg)} alt={item.title} loading="lazy" />;
  }
  if (item.kind === 'job') return <div className="artifact-thumb-ph">⚙ 任务</div>;
  if (item.kind === 'ui') return <div className="artifact-thumb-ph">▣ 界面</div>;
  return <div className="artifact-thumb-ph">LaTeX</div>;
}

function ArtifactDetail({ item, onClose, onInsert, onSendToEditor, toast }) {
  const [fullscreen, setFullscreen] = useState(false);
  const src = item?.preview?.svg ? svgDataUrl(item.preview.svg) : '';
  const text = sourceText(item);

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
            <span title={item.id}>{item.title}</span>
            <span className="artifact-id">#{item.id}</span>
          </div>
          <button className="artifact-close" onClick={onClose} aria-label="关闭">×</button>
        </div>
        {item.preview?.svg ? (
          <div className="artifact-detail-preview">
            <img src={src} alt={item.title} onClick={() => setFullscreen(true)} />
          </div>
        ) : (
          <div className="artifact-detail-empty">该产物没有可预览的图形</div>
        )}
        <div className="artifact-detail-actions">
          {item.preview?.svg && (
            <>
              <OreButton color="secondary" onClick={() => setFullscreen(true)}>全屏</OreButton>
              <OreButton color="secondary" onClick={() => downloadText(item.preview.svg, `${item.id}.svg`, 'image/svg+xml')}>
                下载 SVG
              </OreButton>
            </>
          )}
          {text && (
            <OreButton color="secondary" onClick={() => copyText(text, toast)}>复制源码</OreButton>
          )}
          {item.source?.tex && onSendToEditor && (
            <OreButton color="secondary" onClick={() => { onSendToEditor(item.source.tex); onClose(); }}>发送到编辑器</OreButton>
          )}
          <OreButton variant="hero" onClick={() => { onInsert(item.id); onClose(); }}>重新插入对话</OreButton>
        </div>
        {text && <pre className="artifact-source">{text}</pre>}
      </div>
      {fullscreen && <SvgFullscreen src={src} alt={item.title} onClose={() => setFullscreen(false)} />}
    </div>,
    document.body,
  );
}

export function ArtifactsPanel({ conversationId, onInsert, onSendToEditor, toast }) {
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

  const kinds = useMemo(() => {
    const set = new Set(items.map((i) => i.kind));
    return ['all', ...['formula', 'tikz', 'plot', 'svg', 'ui', 'job'].filter((k) => set.has(k))];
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
    <div className="artifacts-panel">
      <div className="artifacts-toolbar">
        <div className="artifacts-filters">
          {kinds.map((k) => (
            <button key={k} className={`artifact-filter${filter === k ? ' active' : ''}`} onClick={() => setFilter(k)}>
              {k === 'all' ? '全部' : (KIND_LABEL[k] || k)}
            </button>
          ))}
        </div>
        <div className="artifacts-tools">
          <button className="artifact-icon-btn" title="刷新" onClick={() => void load()}>⟳</button>
          <button className="artifact-icon-btn" title="导出 JSON" onClick={exportJson}>JSON</button>
        </div>
      </div>
      {loading && !items.length ? (
        <div className="artifacts-empty"><OreSpinner /> 正在读取产物…</div>
      ) : !shown.length ? (
        <div className="artifacts-empty">本会话还没有可展示的图或任务</div>
      ) : (
        <div className="artifacts-grid">
          {shown.map((item) => (
            <button key={item.id} className="artifact-card" onClick={() => setActive(item)} title={item.title}>
              <div className={`artifact-thumb artifact-thumb-${item.kind}`}>
                <ArtifactThumb item={item} />
              </div>
              <div className="artifact-card-meta">
                <span className="artifact-kind">{KIND_LABEL[item.kind] || item.type}</span>
                <span className="artifact-card-title">{item.title}</span>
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
                        onInsert={onInsert} onSendToEditor={onSendToEditor} toast={toast} />
      )}
    </div>
  );
}
