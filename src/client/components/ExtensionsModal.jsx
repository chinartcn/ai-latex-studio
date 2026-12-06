import React, { useEffect, useRef, useState } from 'react';
import { deleteExtension, installExtension, listExtensions, putExtension } from '../api.js';
import { OreButton, OreDivider, OreTag } from './Ore.jsx';

/** 扩展注入的界面：以沙箱 iframe 承载扩展页面或内联 HTML */
export function ExtensionSlot({ slot, items }) {
  const list = (Array.isArray(items) ? items : []).filter((u) => u.slot === slot);
  if (!list.length) return null;
  return (
    <>
      {list.map((u) => (
        <iframe
          key={`${u.slot}-${u.index}-${u.title}`}
          className={`ext-slot ext-slot-${slot.replace('.', '-')}`}
          title={u.title || '扩展界面'}
          sandbox="allow-scripts allow-forms"
          src={u.url || undefined}
          srcDoc={u.url ? undefined : (u.html || '')}
          style={{ height: `${u.height || 220}px`, width: `${u.width || 280}px` }}
        />
      ))}
    </>
  );
}

export function ExtensionsModal({ open, onClose, toast, onChanged }) {
  const [items, setItems] = useState([]);
  const [busy, setBusy] = useState('');
  const fileRef = useRef(null);

  const load = async () => {
    try {
      setItems(await listExtensions());
    } catch (e) {
      toast(e.message || '读取扩展失败');
    }
  };

  useEffect(() => {
    if (!open) return;
    load();
  }, [open]);

  const toggle = async (ext) => {
    setBusy(ext.id);
    try {
      await putExtension(ext.id, !ext.enabled);
      await load();
      onChanged?.();
    } catch (e) {
      toast(e.message || '操作失败');
    } finally {
      setBusy('');
    }
  };

  const remove = async (ext) => {
    if (!window.confirm(`删除扩展「${ext.name}」？此操作不可恢复。`)) return;
    setBusy(ext.id);
    try {
      await deleteExtension(ext.id);
      await load();
      onChanged?.();
    } catch (e) {
      toast(e.message || '删除失败');
    } finally {
      setBusy('');
    }
  };

  const onImport = async (files) => {
    const file = files?.[0];
    if (!file) return;
    setBusy('import');
    try {
      const data = await new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result).split(',')[1] || '');
        r.onerror = reject;
        r.readAsDataURL(file);
      });
      const res = await installExtension(data);
      toast(`已安装扩展 ${res.id}`);
      await load();
      onChanged?.();
    } catch (e) {
      toast(e.message || '导入失败');
    } finally {
      setBusy('');
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  return (
    <>
      <div className={`mask ${open ? '' : 'hidden'}`} onClick={onClose} />
      <section className={`modal ${open ? '' : 'hidden'}`} aria-hidden={!open}>
        <div className="drawer-head">
          <div>
            <div className="panel-kicker">EXTENSIONS · HOOKS & UI</div>
            <h2>扩展管理</h2>
          </div>
          <div className="row-gap">
            <OreButton color="secondary" onClick={() => fileRef.current?.click()} disabled={busy === 'import'}>
              {busy === 'import' ? '导入中…' : '导入 zip'}
            </OreButton>
            <OreButton color="secondary" onClick={onClose}>✕</OreButton>
          </div>
        </div>
        <input ref={fileRef} type="file" accept=".zip" hidden onChange={(e) => onImport(e.target.files)} />
        <div className="ext-list">
          <p className="hint">
            扩展可订阅观察性钩子（<code>chat:start</code>、<code>tool:after</code>、<code>chat:done</code> 等），
            也可声明 UI 注入槽位（<code>topbar.actions</code>、<code>sidebar.tools</code>、<code>chat.belowComposer</code>）。
            也可以直接让 AI 编写和安装扩展。
          </p>
          <OreDivider />
          {items.length === 0 && <div className="ext-empty">还没有安装扩展。可以让 AI 写一个，或导入 zip。</div>}
          {items.map((ext) => (
            <div className="ext-row" key={ext.id}>
              <div className="ext-main">
                <div className="ext-title">
                  <span>{ext.name}</span>
                  <OreTag variant={ext.enabled ? 'informative' : 'default'} outlined>
                    {ext.enabled ? (ext.loaded ? '已启用' : '未加载') : '已停用'}
                  </OreTag>
                  <span className="ext-ver">v{ext.version}</span>
                </div>
                <div className="ext-id">{ext.id}</div>
                {ext.description && <div className="ext-desc">{ext.description}</div>}
                {ext.error && <div className="ext-error">{ext.error}</div>}
                {ext.ui.length > 0 && (
                  <div className="ext-slots">UI: {ext.ui.map((u) => u.slot).join(' · ')}</div>
                )}
              </div>
              <div className="ext-actions">
                <OreButton color="secondary" onClick={() => toggle(ext)} disabled={busy === ext.id}>
                  {ext.enabled ? '停用' : '启用'}
                </OreButton>
                <OreButton color="secondary"
                           onClick={() => window.open(`/api/extensions/${encodeURIComponent(ext.id)}/export`, '_blank')}>
                  导出
                </OreButton>
                <OreButton color="secondary" onClick={() => remove(ext)} disabled={busy === ext.id}>删除</OreButton>
              </div>
            </div>
          ))}
        </div>
      </section>
    </>
  );
}
