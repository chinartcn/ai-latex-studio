import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

/** 命令面板：Ctrl/⌘+K 或输入 / 唤起，聚合内置操作与扩展注册的命令 */
export function CommandPalette({ open, onClose, commands = [] }) {
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(0);
  const inputRef = useRef(null);
  const listRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    setQuery('');
    setCursor(0);
    const t = setTimeout(() => inputRef.current?.focus(), 30);
    const onKey = (e) => { if (e.key === 'Escape') onClose?.(); };
    window.addEventListener('keydown', onKey);
    return () => { clearTimeout(t); window.removeEventListener('keydown', onKey); };
  }, [open, onClose]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return commands;
    return commands.filter((c) => (
      String(c.title).toLowerCase().includes(q)
      || String(c.group || '').toLowerCase().includes(q)
      || String(c.keywords || '').toLowerCase().includes(q)
    ));
  }, [commands, query]);

  useEffect(() => { setCursor(0); }, [query]);

  useEffect(() => {
    const el = listRef.current?.children?.[cursor];
    el?.scrollIntoView?.({ block: 'nearest' });
  }, [cursor]);

  if (!open) return null;

  const run = (cmd) => {
    if (!cmd) return;
    onClose?.();
    try { cmd.run?.(); } catch { /* 命令自身处理错误 */ }
  };

  const groups = [];
  for (const cmd of filtered) {
    const g = cmd.group || '操作';
    let bucket = groups.find((x) => x.name === g);
    if (!bucket) { bucket = { name: g, items: [] }; groups.push(bucket); }
    bucket.items.push(cmd);
  }

  const onKeyDown = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setCursor((c) => Math.min(filtered.length - 1, c + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setCursor((c) => Math.max(0, c - 1)); }
    else if (e.key === 'Enter') { e.preventDefault(); run(filtered[cursor]); }
  };

  return createPortal(
    <div className="palette-mask" onClick={onClose}>
      <div className="palette" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <input
          ref={inputRef}
          className="palette-input"
          value={query}
          placeholder="搜索命令…  ↑↓ 选择，Enter 执行，Esc 关闭"
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onKeyDown}
        />
        <div className="palette-list" ref={listRef}>
          {!filtered.length ? (
            <div className="palette-empty">没有匹配的命令</div>
          ) : (() => {
            let idx = -1;
            return groups.map((g) => (
              <div key={g.name} className="palette-group">
                <div className="palette-group-name">{g.name}</div>
                {g.items.map((cmd) => {
                  idx += 1;
                  const active = idx === cursor;
                  return (
                    <button key={cmd.id} className={`palette-item${active ? ' active' : ''}`}
                            onMouseEnter={() => setCursor(idx)} onClick={() => run(cmd)}>
                      <span className="palette-item-title">{cmd.title}</span>
                      {cmd.description && <span className="palette-item-desc">{cmd.description}</span>}
                      {cmd.hint && <kbd className="palette-kbd">{cmd.hint}</kbd>}
                    </button>
                  );
                })}
              </div>
            ));
          })()}
        </div>
        <div className="palette-foot">Ctrl/⌘ + K 随时唤起 · 扩展可在 manifest.commands 注册命令</div>
      </div>
    </div>,
    document.body,
  );
}
