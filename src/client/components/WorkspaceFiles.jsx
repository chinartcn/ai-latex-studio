import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { listWorkspace } from '../api.js';
import {
  Book, ChevronRight, FileCode, FileJson, FileText, Image as ImageIcon,
  Palette, RefreshCw, Sigma, Table, Type,
} from 'lucide-react';

const RUNNABLE = new Set(['canvas', 'math', 'tex', 'latex']);

const ICONS = {
  canvas: Palette, math: Sigma, tex: Type, latex: Type,
  md: FileText, txt: FileText, json: FileJson, js: FileCode,
  png: ImageIcon, jpg: ImageIcon, jpeg: ImageIcon, gif: ImageIcon,
  webp: ImageIcon, svg: ImageIcon, pdf: FileText, csv: Table,
};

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

/** 工作区文件树：可进入子目录、打开文件；.canvas / .math / LaTeX 可直接运行 */
export function WorkspaceFiles({ onOpenFile }) {
  const [cwd, setCwd] = useState('.');
  const [entries, setEntries] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('');

  const load = useCallback(async (dir) => {
    setLoading(true);
    setError('');
    try {
      const data = await listWorkspace(dir);
      setEntries(Array.isArray(data.entries) ? data.entries : []);
    } catch (e) {
      setEntries([]);
      setError(e?.message || '读取目录失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(cwd); }, [cwd, load]);

  const crumbs = useMemo(() => {
    if (cwd === '.' || !cwd) return [];
    const parts = cwd.split('/').filter(Boolean);
    return parts.map((name, i) => ({ name, path: parts.slice(0, i + 1).join('/') }));
  }, [cwd]);

  const visible = useMemo(() => {
    const kw = filter.trim().toLowerCase();
    if (!kw) return entries;
    return entries.filter((e) => String(e.name || '').toLowerCase().includes(kw));
  }, [entries, filter]);

  const open = (entry) => {
    if (!entry) return;
    if (entry.type === 'dir') { setCwd(entry.path); setFilter(''); return; }
    onOpenFile?.({ path: entry.path, name: entry.name, size: entry.size });
  };

  return (
    <div className="ws-files">
      <div className="ws-files-bar">
        <div className="ws-crumb">
          <button className="ws-crumb-item" onClick={() => setCwd('.')} title="工作区根目录">工作区</button>
          {crumbs.map((c) => (
            <React.Fragment key={c.path}>
              <span className="ws-crumb-sep">/</span>
              <button className="ws-crumb-item" onClick={() => setCwd(c.path)} title={c.path}>{c.name}</button>
            </React.Fragment>
          ))}
        </div>
        <button className="ws-refresh" onClick={() => void load(cwd)} title="刷新" aria-label="刷新"><RefreshCw size={15} /></button>
      </div>

      <input className="ws-search" value={filter} onChange={(e) => setFilter(e.target.value)}
             placeholder="筛选文件…" spellCheck={false} />

      <div className="ws-list">
        {loading && <div className="ws-hint">正在读取…</div>}
        {!loading && error && <div className="ws-hint is-error">{error}</div>}
        {!loading && !error && !visible.length && <div className="ws-hint">这个目录是空的</div>}
        {!loading && !error && visible.map((entry) => {
          const ext = extOf(entry.name);
          const isDir = entry.type === 'dir';
          return (
            <button key={entry.path} className={`ws-entry ${isDir ? 'is-dir' : 'is-file'}`}
                    onClick={() => open(entry)} title={entry.path}>
              <span className="ws-entry-icon">
                {isDir
                  ? (cwd === '.' && entry.name === 'skill' ? <Book size={13} /> : <ChevronRight size={13} />)
                  : (ICONS[ext] ? React.createElement(ICONS[ext], { size: 13 }) : '·')}
              </span>
              <span className="ws-entry-name">{entry.name}</span>
              {isDir ? (
                <span className="ws-entry-meta">目录</span>
              ) : RUNNABLE.has(ext) ? (
                <span className="ws-entry-run">运行</span>
              ) : (
                <span className="ws-entry-meta">{formatSize(entry.size)}</span>
              )}
            </button>
          );
        })}
      </div>

      <div className="ws-files-foot">
        支持运行 <code>.canvas</code> <code>.math</code> <code>.tex</code>
      </div>
    </div>
  );
}
