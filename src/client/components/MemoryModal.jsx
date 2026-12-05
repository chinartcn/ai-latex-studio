import React, { useEffect, useState } from 'react';
import { addMemory, deleteMemory, listMemories } from '../api.js';
import { OreButton, OreSpinner, OreTag } from './Ore.jsx';

export function MemoryModal({ open, onClose, toast }) {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(false);
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [tags, setTags] = useState('');
  const [saving, setSaving] = useState(false);

  const load = async () => {
    setLoading(true);
    try { setItems(await listMemories()); }
    catch (e) { toast?.(e.message || '读取记忆失败'); }
    finally { setLoading(false); }
  };

  useEffect(() => { if (open) load(); }, [open]);

  if (!open) return null;

  const submit = async () => {
    const name = title.trim();
    const text = content.trim();
    if (!name) { toast?.('标题不能为空'); return; }
    if (!text) { toast?.('记忆内容不能为空'); return; }
    setSaving(true);
    try {
      await addMemory(name, text, tags.split(/[,，\s]+/).filter(Boolean));
      setTitle('');
      setContent('');
      setTags('');
      await load();
    } catch (e) { toast?.(e.message || '保存失败'); }
    finally { setSaving(false); }
  };

  const remove = async (id) => {
    if (!window.confirm('删除这条记忆？')) return;
    try { await deleteMemory(id); await load(); }
    catch (e) { toast?.(e.message || '删除失败'); }
  };

  return (
    <div className="mask" onClick={onClose}>
      <div className="modal memory-modal" onClick={(e) => e.stopPropagation()}>
        <div className="memory-head">
          <div>
            <div className="panel-kicker">LONG-TERM MEMORY</div>
            <h2>记忆区</h2>
          </div>
          <div className="memory-head-actions">
            <OreTag variant="primary" outlined>{items.length} 条</OreTag>
            <OreButton color="secondary" onClick={onClose}>关闭</OreButton>
          </div>
        </div>

        <div className="memory-form">
          <input className="memory-title-input" value={title} onChange={(e) => setTitle(e.target.value)}
                 placeholder="标题（必填），例如：回答语言偏好" maxLength={80} />
          <textarea value={content} onChange={(e) => setContent(e.target.value)}
                    placeholder="写一条希望 AI 长期记住的信息，例如：我习惯用中文回答，图表优先用 TikZ。" />
          <div className="memory-form-bar">
            <input value={tags} onChange={(e) => setTags(e.target.value)} placeholder="标签，逗号分隔（可选）" />
            <OreButton variant="hero" onClick={submit} loading={saving}
                       disabled={saving || !title.trim() || !content.trim()}>
              保存记忆
            </OreButton>
          </div>
        </div>

        <div className="memory-list">
          {loading ? (
            <div className="editor-empty"><OreSpinner /> 正在读取…</div>
          ) : items.length === 0 ? (
            <div className="editor-empty">还没有长期记忆。模型也可以通过 remember 工具写入。</div>
          ) : items.map((m) => (
            <div className="memory-item" key={m.id}>
              <div className="memory-title">{m.title}</div>
              <div className="memory-content">{m.content}</div>
              <div className="memory-meta">
                <span>{new Date(m.updatedAt || m.createdAt).toLocaleString('zh-CN')}</span>
                {(m.tags || []).map((t) => <span className="memory-tag" key={t}>{t}</span>)}
                <button className="memory-delete" onClick={() => remove(m.id)}>删除</button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
