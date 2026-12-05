import React, { useEffect, useState } from 'react';
import { getHealth, getSettings, putSettings } from '../api.js';
import { OreButton, OreDivider, OreSwitch } from './Ore.jsx';

const EMPTY = {
  baseURL: '', model: '', temperature: 0.3, extraSystemPrompt: '',
  injectSkill: true, stream: true, hasApiKey: false, collapseLines: 6,
};

export function SettingsDrawer({ open, onClose, onSaved, toast }) {
  const [form, setForm] = useState(EMPTY);
  const [apiKey, setApiKey] = useState('');
  const [health, setHealth] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    getSettings().then(setForm).catch((e) => toast(e.message));
    setApiKey('');
    setHealth('');
  }, [open]);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const save = async () => {
    setBusy(true);
    try {
      const patch = {
        OPENAI_BASE_URL: form.baseURL.trim(),
        OPENAI_MODEL: form.model.trim(),
        OPENAI_TEMPERATURE: form.temperature,
        EXTRA_SYSTEM_PROMPT: form.extraSystemPrompt,
        INJECT_SKILL: form.injectSkill,
        STREAM: form.stream,
        INPUT_COLLAPSE_LINES: form.collapseLines,
      };
      if (apiKey.trim()) patch.OPENAI_API_KEY = apiKey.trim();
      const next = await putSettings(patch);
      setForm(next);
      setApiKey('');
      onSaved?.(next);
      toast('设置已保存，立即生效');
      onClose();
    } catch (e) {
      toast(e.message || '保存失败');
    } finally {
      setBusy(false);
    }
  };

  const checkHealth = async () => {
    try {
      const h = await getHealth(true);
      setHealth(JSON.stringify(h, null, 2));
      onSaved?.(await getSettings());
      toast(h.tex.ready ? `TeX 已就绪：${h.tex.tex} + ${h.tex.conv}` : '未检测到 TeX 引擎，图形将显示源码');
    } catch (e) {
      setHealth(e.message);
    }
  };

  return (
    <>
      <div className={`mask ${open ? '' : 'hidden'}`} onClick={onClose} />
      <aside className={`drawer ${open ? '' : 'hidden'}`} aria-hidden={!open}>
        <div className="drawer-head">
          <div>
            <div className="panel-kicker">ORE UI · SETTINGS</div>
            <h2>设置</h2>
          </div>
          <OreButton color="secondary" onClick={onClose} ariaLabel="关闭设置">✕</OreButton>
        </div>
        <div className="drawer-body">
          <p className="hint">
            兼容任何 OpenAI 格式网关：OpenAI / DeepSeek / Qwen / Moonshot / Ollama / vLLM / one-api。
            修改写入 <code>data/settings.json</code>，优先级高于 <code>.env</code>，无需重启。
          </p>

          <label className="field">
            <span>Base URL</span>
            <input value={form.baseURL || ''} onChange={set('baseURL')} placeholder="https://api.openai.com/v1" />
            <small>填到 /v1 即可；也可直接填完整的 /chat/completions 地址</small>
          </label>
          <label className="field">
            <span>API Key</span>
            <input type="password" value={apiKey} onChange={(e) => setApiKey(e.target.value)}
                   placeholder="留空表示不修改" autoComplete="off" />
            <small className={form.hasApiKey ? 'key-ok' : ''}>
              {form.hasApiKey ? '已配置（留空保持现有 Key）' : '尚未配置'}
            </small>
          </label>
          <label className="field">
            <span>模型</span>
            <input value={form.model || ''} onChange={set('model')} placeholder="gpt-4o-mini" />
          </label>
          <label className="field">
            <span>Temperature</span>
            <input type="number" step="0.1" min="0" max="2" value={form.temperature ?? 0.3}
                   onChange={(e) => setForm((f) => ({ ...f, temperature: e.target.value }))} />
          </label>
          <label className="field">
            <span>附加 System Prompt</span>
            <textarea rows="3" value={form.extraSystemPrompt || ''} onChange={set('extraSystemPrompt')}
                      placeholder="例如：始终使用中文回答，图内标签用英文" />
          </label>

          <label className="field">
            <span>长消息折叠行数</span>
            <input type="number" min="0" max="50" step="1" value={form.collapseLines ?? 6}
                   onChange={(e) => setForm((f) => ({ ...f, collapseLines: e.target.value }))} />
            <small>你发送的消息超过该行数时默认折叠，可点击「展开」查看；0 表示不折叠</small>
          </label>

          <OreDivider />
          <div className="switch-row">
            <OreSwitch checked={Boolean(form.injectSkill)} onChange={(v) => setForm((f) => ({ ...f, injectSkill: v }))} />
            <span>自动注入 <code>skill.md</code> 作为输出规范（推荐）</span>
          </div>
          <div className="switch-row">
            <OreSwitch checked={Boolean(form.stream)} onChange={(v) => setForm((f) => ({ ...f, stream: v }))} />
            <span>流式输出（SSE）</span>
          </div>

          <div className="drawer-actions">
            <OreButton variant="hero" disabled={busy} loading={busy} onClick={save}>保存设置</OreButton>
            <OreButton color="secondary" onClick={checkHealth}>重新检测 TeX 引擎</OreButton>
          </div>
          {health && <pre className="health-out">{health}</pre>}
        </div>
      </aside>
    </>
  );
}

export function SkillModal({ open, onClose, toast }) {
  const [text, setText] = useState('');
  useEffect(() => {
    if (!open) return;
    fetch('/api/skill').then((r) => r.text()).then(setText).catch((e) => toast(e.message));
  }, [open]);
  return (
    <>
      <div className={`mask ${open ? '' : 'hidden'}`} onClick={onClose} />
      <section className={`modal ${open ? '' : 'hidden'}`} aria-hidden={!open}>
        <div className="drawer-head">
          <div>
            <div className="panel-kicker">SYSTEM PROMPT · CONTRACT</div>
            <h2>skill.md · AI 写作与渲染契约</h2>
          </div>
          <div className="row-gap">
            <OreButton color="secondary" onClick={() => navigator.clipboard?.writeText(text).then(() => toast('已复制 skill.md'))}>复制</OreButton>
            <OreButton color="secondary" onClick={onClose}>✕</OreButton>
          </div>
        </div>
        <pre className="skill-content">{text}</pre>
      </section>
    </>
  );
}
