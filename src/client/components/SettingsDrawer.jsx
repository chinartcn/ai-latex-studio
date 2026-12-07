import React, { useEffect, useState } from 'react';
import { checkUpdate, fetchModels, getAbout, getHealth, getSettings, putSettings, testMcpServer } from '../api.js';
import { OreButton, OreDivider, OreSwitch } from './Ore.jsx';
import { UpdateNotice } from './UpdateNotice.jsx';
import { Check, Circle, X } from 'lucide-react';

const EMPTY = {
  baseURL: '', model: '', temperature: 0.3, extraSystemPrompt: '',
  injectSkill: true, stream: true, hasApiKey: false, collapseLines: 6,
  toolHistoryCompact: true,
  shellPermission: 'readonly',
  shellConfirm: { readonly: 'none', workspace: 'dangerous', full: 'all' },
  searchSources: ['searchfree', 'uapis'], searchMode: 'order', hasBochaKey: false,
  duckduckgoApiUrl: '', searchCustomSources: [], mcpServers: [],
  providers: [], activeProviderId: '', models: [],
};

const TABS = [
  { id: 'ai', label: 'AI 供应商' },
  { id: 'chat', label: '对话' },
  { id: 'shell', label: 'Shell 权限' },
  { id: 'search', label: '搜索' },
  { id: 'mcp', label: 'MCP' },
  { id: 'about', label: '关于' },
];

const BUILTIN_SOURCES = [
  { id: 'searchfree', label: 'searchfree（免 Key）' },
  { id: 'uapis', label: 'uapis（免 Key）' },
  { id: 'bocha', label: '博查 Bocha（需 Key）' },
  { id: 'duckduckgo', label: 'DuckDuckGo API（自建/公共）' },
];

const PERM_LABELS = { readonly: '仅读取', workspace: '工作区内修改', full: '完全控制' };
const CONFIRM_DEFAULTS = { readonly: 'none', workspace: 'dangerous', full: 'all' };

export function SettingsDrawer({ open, onClose, onSaved, toast, onUpdate }) {
  const [form, setForm] = useState(EMPTY);
  const [tab, setTab] = useState('ai');
  const [bochaApiKey, setBochaApiKey] = useState('');
  const [health, setHealth] = useState('');
  const [busy, setBusy] = useState(false);
  const [about, setAbout] = useState(null);
  const [updateInfo, setUpdateInfo] = useState(null);
  const [notice, setNotice] = useState(null);
  const [checking, setChecking] = useState(false);
  const [mcpTests, setMcpTests] = useState({});
  const [modelTests, setModelTests] = useState({});

  useEffect(() => {
    if (!open) return;
    getSettings().then((s) => {
      let providers = Array.isArray(s.providers) ? s.providers : [];
      let activeProviderId = String(s.activeProviderId || '');
      // 兼容旧的单供应商配置：还没有供应商卡片但已有生效的 Base URL → 自动生成一张
      if (!providers.length && s.baseURL) {
        providers = [{
          id: 'p-default',
          name: '默认供应商',
          baseURL: s.baseURL,
          models: Array.isArray(s.models) ? s.models : [],
          defaultModel: s.model || '',
          hasApiKey: Boolean(s.hasApiKey),
          _newKey: '',
        }];
        activeProviderId = 'p-default';
      }
      if (!activeProviderId && providers.length) activeProviderId = providers[0].id;
      setForm({
        ...EMPTY,
        ...s,
        searchSources: Array.isArray(s.searchSources) ? s.searchSources : EMPTY.searchSources,
        searchCustomSources: Array.isArray(s.searchCustomSources) ? s.searchCustomSources : [],
        mcpServers: Array.isArray(s.mcpServers) ? s.mcpServers : [],
        providers,
        activeProviderId,
        models: Array.isArray(s.models) ? s.models : [],
      });
    }).catch((e) => toast(e.message));
    setBochaApiKey('');
    setHealth('');
    setTab('ai');
    getAbout().then(setAbout).catch(() => {});
  }, [open]);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const toggleSource = (id) => setForm((f) => {
    const list = Array.isArray(f.searchSources) ? f.searchSources : [];
    return {
      ...f,
      searchSources: list.includes(id) ? list.filter((x) => x !== id) : [...list, id],
    };
  });

  const updateCustom = (idx, patch) => setForm((f) => ({
    ...f,
    searchCustomSources: (f.searchCustomSources || []).map((s, i) => (i === idx ? { ...s, ...patch } : s)),
  }));

  const addCustom = () => setForm((f) => ({
    ...f,
    searchCustomSources: [...(f.searchCustomSources || []), {
      id: `src-${Date.now().toString(36)}`,
      name: '',
      type: 'bocha',
      url: '',
      enabled: true,
      hasApiKey: false,
      _newKey: '',
    }],
  }));

  const removeCustom = (idx) => setForm((f) => ({
    ...f,
    searchCustomSources: (f.searchCustomSources || []).filter((_, i) => i !== idx),
  }));

  const addMcp = () => setForm((f) => ({
    ...f,
    mcpServers: [...(f.mcpServers || []), {
      id: `mcp-${Date.now().toString(36)}`,
      name: '',
      url: '',
      enabled: true,
      hasToken: false,
      _newToken: '',
    }],
  }));

  const updateMcp = (idx, patch) => setForm((f) => ({
    ...f,
    mcpServers: (f.mcpServers || []).map((s, i) => (i === idx ? { ...s, ...patch } : s)),
  }));

  const removeMcp = (idx) => setForm((f) => ({
    ...f,
    mcpServers: (f.mcpServers || []).filter((_, i) => i !== idx),
  }));

  /* ---------------------------- AI 供应商（操作即点即存，无需点「保存设置」） ---------------------------- */
  const serializeProviders = (list) => JSON.stringify((list || []).map((p) => ({
    id: p.id,
    name: p.name || '',
    baseURL: p.baseURL || '',
    models: Array.isArray(p.models) ? p.models : [],
    defaultModel: p.defaultModel || '',
    apiKey: p._newKey || '',
  })));

  const persistProviders = async (next) => {
    try {
      const r = await putSettings({
        AI_PROVIDERS: serializeProviders(next.providers),
        ACTIVE_PROVIDER: next.activeProviderId || '',
      });
      setForm((f) => ({
        ...f,
        ...r,
        providers: Array.isArray(r.providers) ? r.providers : next.providers,
        activeProviderId: r.activeProviderId || next.activeProviderId || '',
      }));
      onSaved?.(r);
    } catch (e) {
      toast(e.message || '供应商配置保存失败');
    }
  };

  const addProvider = () => {
    const p = {
      id: `p-${Date.now().toString(36)}`,
      name: '',
      baseURL: '',
      models: [],
      defaultModel: '',
      hasApiKey: false,
      _newKey: '',
    };
    const next = { ...form, providers: [...(form.providers || []), p] };
    setForm(next);
    void persistProviders(next);
  };

  // 文本字段（名称 / Base URL / Key）输入时只更新本地，失焦即保存
  const updateProvider = (idx, patch) => setForm((f) => ({
    ...f,
    providers: (f.providers || []).map((p, i) => (i === idx ? { ...p, ...patch } : p)),
  }));
  const commitProviders = () => { void persistProviders(form); };

  const removeProvider = (idx) => {
    const providers = (form.providers || []).filter((_, i) => i !== idx);
    const removed = (form.providers || [])[idx];
    const activeRemoved = removed && removed.id === form.activeProviderId;
    const next = {
      ...form,
      providers,
      ...(activeRemoved ? { activeProviderId: providers[0]?.id || '' } : {}),
    };
    setForm(next);
    void persistProviders(next);
  };

  const setActiveProvider = (id) => {
    const next = { ...form, activeProviderId: id };
    setForm(next);
    void persistProviders(next); // 点击即生效
  };

  const providerModels = (p) => {
    const list = Array.isArray(p?.models) ? p.models : [];
    const cur = String(p?.defaultModel || '');
    return cur && !list.includes(cur) ? [cur, ...list] : list;
  };

  const getProviderModels = async (idx) => {
    const p = (form.providers || [])[idx];
    if (!p) return;
    setModelTests((t) => ({ ...t, [p.id]: '获取中…' }));
    try {
      const r = await fetchModels({
        id: p.id,
        baseURL: String(p.baseURL || '').trim(),
        apiKey: String(p._newKey || '').trim(),
      });
      const providers = (form.providers || []).map((x, i) => (
        i === idx ? { ...x, models: r.models, defaultModel: x.defaultModel || r.models[0] || '' } : x
      ));
      const next = { ...form, providers };
      setForm(next);
      void persistProviders(next);
      setModelTests((t) => ({ ...t, [p.id]: `已获取 ${r.models.length} 个模型` }));
    } catch (e) {
      setModelTests((t) => ({ ...t, [p.id]: `失败：${e.message}` }));
    }
  };

  const testMcp = async (idx) => {
    const srv = (form.mcpServers || [])[idx];
    if (!srv) return;
    setMcpTests((t) => ({ ...t, [srv.id]: '测试中…' }));
    try {
      const r = await testMcpServer({
        id: srv.id,
        name: srv.name,
        url: srv.url,
        token: srv._newToken || undefined,
      });
      const names = (r.tools || []).map((x) => x.name).slice(0, 4).join(', ');
      setMcpTests((t) => ({
        ...t,
        [srv.id]: r.count
          ? `连接成功：${r.count} 个工具${names ? `（${names}${r.count > 4 ? '…' : ''}）` : ''}`
          : '连接成功，但没有可用工具',
      }));
    } catch (e) {
      setMcpTests((t) => ({ ...t, [srv.id]: `测试失败：${e.message}` }));
    }
  };

  const setConfirm = (mode, value) => {
    if (value === 'none') {
      const ok = window.confirm(
        `将「${PERM_LABELS[mode]}」设为不拦截：AI 执行的命令将不会弹窗确认，可能修改或删除文件。确定继续？`,
      );
      if (!ok) return;
    }
    setForm((f) => ({
      ...f,
      shellConfirm: { ...(f.shellConfirm || {}), [mode]: value },
    }));
  };

  const save = async () => {
    setBusy(true);
    try {
      const patch = {
        OPENAI_BASE_URL: form.baseURL.trim(),
        // 模型由供应商卡片维护并即时保存，这里不再提交 OPENAI_MODEL，避免用旧快照覆盖
        OPENAI_TEMPERATURE: form.temperature,
        EXTRA_SYSTEM_PROMPT: form.extraSystemPrompt,
        INJECT_SKILL: form.injectSkill,
        STREAM: form.stream,
        INPUT_COLLAPSE_LINES: form.collapseLines,
        TOOL_HISTORY_COMPACT: Boolean(form.toolHistoryCompact),
        SHELL_PERMISSION: form.shellPermission,
        SHELL_CONFIRM_READONLY: (form.shellConfirm || {}).readonly || CONFIRM_DEFAULTS.readonly,
        SHELL_CONFIRM_WORKSPACE: (form.shellConfirm || {}).workspace || CONFIRM_DEFAULTS.workspace,
        SHELL_CONFIRM_FULL: (form.shellConfirm || {}).full || CONFIRM_DEFAULTS.full,
        SEARCH_SOURCES: (form.searchSources || []).join(','),
        SEARCH_MODE: form.searchMode === 'random' ? 'random' : 'order',
        DUCKDUCKGO_API_URL: String(form.duckduckgoApiUrl || '').trim(),
        SEARCH_CUSTOM_SOURCES: JSON.stringify((form.searchCustomSources || []).map((s) => ({
          id: s.id,
          name: s.name,
          type: s.type || 'bocha',
          url: s.url || '',
          tool: s.tool || '',
          args: s.args || '',
          enabled: s.enabled !== false,
          apiKey: s._newKey || '',
        }))),
        MCP_SERVERS: JSON.stringify((form.mcpServers || []).map((s) => ({
          id: s.id,
          name: s.name || '',
          url: s.url || '',
          enabled: s.enabled !== false,
          token: s._newToken || '',
        }))),
        AI_PROVIDERS: serializeProviders(form.providers),
        ACTIVE_PROVIDER: form.activeProviderId || '',
      };
      if (bochaApiKey.trim()) patch.BOCHA_API_KEY = bochaApiKey.trim();
      const next = await putSettings(patch);
      setForm((prev) => ({ ...prev, ...next }));
      setBochaApiKey('');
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

  const checkForUpdate = async () => {
    if (checking) return;
    if (about?.updateDisabled) {
      const reason = about.updateDisabledReason || '当前版本为离线发行版，不支持在线更新。';
      setUpdateInfo({ disabled: true, reason });
      toast(reason);
      return;
    }
    setChecking(true);
    try {
      const info = await checkUpdate();
      setUpdateInfo(info);
      if (info.disabled) {
        toast(info.reason || '当前版本不支持在线更新');
        return;
      }
      if (!info.available) {
        toast(`已是最新版本 v${info.version || '—'}`);
        return;
      }
      // 与启动自动检查一致：弹出确认弹窗，由用户决定是否更新
      setNotice(info);
    } catch (e) {
      toast(e.message || '检查更新失败');
    } finally {
      setChecking(false);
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
          <OreButton color="secondary" onClick={onClose} ariaLabel="关闭设置"><X size={16} /></OreButton>
        </div>
        <div className="drawer-body">
          {tab === 'ai' && (
          <>
          <p className="hint">
            兼容任何 OpenAI 格式网关：OpenAI / DeepSeek / Qwen / Moonshot / Ollama / vLLM / one-api。
            可保存多套供应商配置并一键切换；修改写入 <code>data/settings.json</code>，优先级高于 <code>.env</code>，无需重启。
          </p>

          <div className="panel-kicker">PROVIDERS · AI 供应商（可配置多个）</div>
          <div className="custom-sources">
            <div className="custom-sources-head">
              <span>供应商列表</span>
              <OreButton color="secondary" onClick={addProvider}>＋ 添加</OreButton>
            </div>
            {(form.providers || []).length === 0 && (
              <div className="custom-empty">
                点「＋ 添加」创建供应商，填写 Base URL / API Key 后点「设为当前」立即生效，无需保存。
              </div>
            )}
            {(form.providers || []).map((p, idx) => {
              const isActive = p.id === form.activeProviderId;
              const models = providerModels(p);
              return (
                <div className="custom-source" key={p.id}>
                  <div className="custom-source-row">
                    <input value={p.name || ''} placeholder="名称（如 OpenAI / DeepSeek）"
                           onChange={(e) => updateProvider(idx, { name: e.target.value })}
                           onBlur={commitProviders} />
                    <button type="button"
                            className={`source-toggle${isActive ? ' on' : ''}`}
                            onClick={() => setActiveProvider(p.id)}
                            aria-pressed={isActive}
                            title="切换为当前供应商，点击立即生效">
                      <span className="source-check">{isActive ? <Check size={14} /> : <Circle size={14} />}</span>
                      <span>{isActive ? '当前供应商' : '设为当前'}</span>
                    </button>
                    <button className="custom-remove" onClick={() => removeProvider(idx)} title="移除供应商"><X size={14} /></button>
                  </div>
                  <input value={p.baseURL || ''} placeholder="Base URL，如 https://api.deepseek.com/v1"
                         onChange={(e) => updateProvider(idx, { baseURL: e.target.value })}
                         onBlur={commitProviders} />
                  <input type="password" value={p._newKey || ''}
                         placeholder={p.hasApiKey ? '已配置 API Key，留空保持' : 'API Key（留空保持现有 Key）'}
                         onChange={(e) => updateProvider(idx, { _newKey: e.target.value })}
                         onBlur={commitProviders} autoComplete="off" />
                  <div className="provider-model-row">
                    <select value={p.defaultModel || ''}
                            onChange={(e) => {
                              const next = {
                                ...form,
                                providers: (form.providers || []).map((x, i) => (i === idx ? { ...x, defaultModel: e.target.value } : x)),
                              };
                              setForm(next);
                              void persistProviders(next); // 选模型立即生效
                            }}>
                      <option value="">{models.length ? '选择模型…' : '点「获取模型」后可选'}</option>
                      {models.map((m) => <option key={m} value={m}>{m}</option>)}
                    </select>
                    <OreButton color="secondary" onClick={() => getProviderModels(idx)}>获取模型</OreButton>
                    {modelTests[p.id] && <small>{modelTests[p.id]}</small>}
                  </div>
                </div>
              );
            })}
          </div>

          <OreDivider />
          <div className="panel-kicker">GLOBAL · 共用设置（所有供应商通用）</div>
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
          <small className="confirm-hint">
            供应商的增删改与切换均即时保存生效；Temperature / System Prompt 等共用设置修改后点底部「保存设置」。
          </small>
          </>
          )}

          {tab === 'chat' && (
          <>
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
          <div className="switch-row">
            <OreSwitch checked={form.toolHistoryCompact !== false}
                       onChange={(v) => setForm((f) => ({ ...f, toolHistoryCompact: v }))} />
            <span>自动压缩工具调用历史（每 15 轮清理一次，仅保留最近 10 轮明细，扩展可通过 <code>history:compact</code> 钩子定制）</span>
          </div>
          </>
          )}

          {tab === 'shell' && (
          <>
          <p className="hint">Shell 工具始终可用，能执行什么由下方权限模式决定；命令确认弹窗按各权限模式的确认策略触发。</p>
          <label className="field">
            <span>Shell 权限</span>
            <select value={form.shellPermission || 'readonly'}
                    onChange={(e) => setForm((f) => ({ ...f, shellPermission: e.target.value }))}>
              <option value="readonly">仅读取（只读工作区，不允许更改）</option>
              <option value="workspace">工作区内修改（允许在工作区执行 shell）</option>
              <option value="full">完全控制（无限制，执行前弹窗确认）</option>
            </select>
            <small>权限模式直接决定 shell 工具的行为边界；确认策略可在下方按权限分别设置。</small>
          </label>

          <div className="panel-kicker">SHELL · 确认策略（按权限分别设置）</div>
          {['readonly', 'workspace', 'full'].map((mode) => (
            <label className="field" key={mode}>
              <span>{PERM_LABELS[mode]}</span>
              <select value={(form.shellConfirm || {})[mode] || CONFIRM_DEFAULTS[mode]}
                      onChange={(e) => setConfirm(mode, e.target.value)}>
                <option value="all">全部命令都确认</option>
                <option value="dangerous">仅危险命令确认（rm、mv、sudo 等）</option>
                <option value="none">不拦截（直接执行）</option>
              </select>
            </label>
          ))}
          <small className="confirm-hint">
            「仅读取」会禁止 fs_write / node_run / save_svg 修改 workspace；选择「不拦截」时会弹出危险提醒。
          </small>
          </>
          )}

          {tab === 'search' && (
          <>
          <OreDivider />
          <div className="panel-kicker">SEARCH · 搜索来源</div>
          <label className="field">
            <span>选择模式</span>
            <select value={form.searchMode || 'order'}
                    onChange={(e) => setForm((f) => ({ ...f, searchMode: e.target.value }))}>
              <option value="order">按顺序优先（失败自动切换下一个）</option>
              <option value="random">随机选择（每次打乱来源顺序）</option>
            </select>
          </label>

          <div className="search-sources">
            {BUILTIN_SOURCES.map((src) => {
              const on = (form.searchSources || []).includes(src.id);
              return (
                <button type="button" key={src.id}
                        className={`source-toggle${on ? ' on' : ''}`}
                        onClick={() => toggleSource(src.id)}
                        aria-pressed={on}>
                  <span className="source-check">{on ? <Check size={14} /> : <Circle size={14} />}</span>
                  <span>{src.label}</span>
                </button>
              );
            })}
          </div>

          {(form.searchSources || []).includes('bocha') && (
            <label className="field">
              <span>Bocha API Key</span>
              <input type="password" value={bochaApiKey} onChange={(e) => setBochaApiKey(e.target.value)}
                     placeholder="留空表示不修改" autoComplete="off" />
              <small className={form.hasBochaKey ? 'key-ok' : ''}>
                {form.hasBochaKey ? '已配置（留空保持现有 Key）' : '尚未配置，博查来源会失败并回退到其它来源'}
              </small>
            </label>
          )}

          {(form.searchSources || []).includes('duckduckgo') && (
            <label className="field">
              <span>DuckDuckGo API 地址</span>
              <input value={form.duckduckgoApiUrl || ''} onChange={set('duckduckgoApiUrl')}
                     placeholder="https://duckduckgo-api.vercel.app" />
              <small>可填公共实例或自建地址（<code>/search?q=...&amp;max_results=...</code>），留空使用默认。</small>
            </label>
          )}

          <div className="custom-sources">
            <div className="custom-sources-head">
              <span>自定义来源</span>
              <OreButton color="secondary" onClick={addCustom}>＋ 添加</OreButton>
            </div>
            {(form.searchCustomSources || []).length === 0 && (
              <div className="custom-empty">可添加多个来源，例如多个 Bocha Key、多个 DuckDuckGo 实例，或远程 MCP Server。</div>
            )}
            {(form.searchCustomSources || []).map((src, idx) => (
              <div className="custom-source" key={src.id}>
                <div className="custom-source-row">
                  <input value={src.name || ''} placeholder="名称（可选）"
                         onChange={(e) => updateCustom(idx, { name: e.target.value })} />
                  <select value={src.type || 'bocha'}
                          onChange={(e) => updateCustom(idx, { type: e.target.value })}>
                    <option value="bocha">Bocha</option>
                    <option value="duckduckgo">DuckDuckGo</option>
                    <option value="mcp">MCP Server</option>
                  </select>
                  <input type="checkbox" className="custom-enable"
                         checked={src.enabled !== false}
                         onChange={(e) => updateCustom(idx, { enabled: e.target.checked })}
                         title="启用该来源" />
                  <button className="custom-remove" onClick={() => removeCustom(idx)} title="移除来源"><X size={14} /></button>
                </div>
                <input value={src.url || ''} placeholder={
                  src.type === 'mcp'
                    ? 'MCP Streamable HTTP 端点，如 https://example.com/mcp'
                    : src.type === 'duckduckgo'
                      ? '实例地址，如 https://ddg.example.com'
                      : '接口地址，留空用 https://api.bocha.cn/v1/web-search'
                } onChange={(e) => updateCustom(idx, { url: e.target.value })} />
                {src.type === 'mcp' && (
                  <>
                    <input value={src.tool || ''} placeholder="工具名（留空自动选择 search 类工具）"
                           onChange={(e) => updateCustom(idx, { tool: e.target.value })} />
                    <input value={src.args || ''}
                           placeholder='参数模板 JSON，默认 {"query":"{{query}}","max_results":"{{max_results}}"}'
                           onChange={(e) => updateCustom(idx, { args: e.target.value })} />
                  </>
                )}
                <input type="password" value={src._newKey || ''}
                       placeholder={
                         src.type === 'mcp'
                           ? (src.hasApiKey ? '已配置 Bearer Token，留空保持' : 'Bearer Token（可选）')
                           : (src.hasApiKey ? '已配置，留空保持' : 'API Key（DuckDuckGo 可留空）')
                       }
                       onChange={(e) => updateCustom(idx, { _newKey: e.target.value })} autoComplete="off" />
              </div>
            ))}
          </div>
          </>
          )}

          {tab === 'mcp' && (
          <>
          <OreDivider />
          <div className="panel-kicker">MCP · 工具服务器</div>
          <div className="custom-sources">
            <div className="custom-sources-head">
              <span>MCP Server</span>
              <OreButton color="secondary" onClick={addMcp}>＋ 添加</OreButton>
            </div>
            {(form.mcpServers || []).length === 0 && (
              <div className="custom-empty">
                连接远程 MCP Server 后，其工具会以 <code>mcp_服务器名_工具名</code> 自动加入模型可用工具。
              </div>
            )}
            {(form.mcpServers || []).map((srv, idx) => (
              <div className="custom-source" key={srv.id}>
                <div className="custom-source-row">
                  <input value={srv.name || ''} placeholder="名称（可选）"
                         onChange={(e) => updateMcp(idx, { name: e.target.value })} />
                  <input type="checkbox" className="custom-enable"
                         checked={srv.enabled !== false}
                         onChange={(e) => updateMcp(idx, { enabled: e.target.checked })}
                         title="启用该服务器" />
                  <button className="custom-remove" onClick={() => removeMcp(idx)} title="移除服务器"><X size={14} /></button>
                </div>
                <input value={srv.url || ''} placeholder="MCP Streamable HTTP 端点，如 https://example.com/mcp"
                       onChange={(e) => updateMcp(idx, { url: e.target.value })} />
                <input type="password" value={srv._newToken || ''}
                       placeholder={srv.hasToken ? '已配置 Token，留空保持' : 'Bearer Token（可选）'}
                       onChange={(e) => updateMcp(idx, { _newToken: e.target.value })} autoComplete="off" />
                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <OreButton color="secondary" onClick={() => testMcp(idx)}>测试连接</OreButton>
                  {mcpTests[srv.id] && <small>{mcpTests[srv.id]}</small>}
                </div>
              </div>
            ))}
          </div>
          </>
          )}

          {tab === 'about' && (
          <>
          <OreDivider />
          <div className="panel-kicker">UPDATE · 检查更新</div>
          <div className="update-row">
            <span className="update-version">当前版本 v{about?.version || '—'}</span>
            <OreButton
              color="secondary"
              disabled={checking || Boolean(about?.updateDisabled)}
              loading={checking}
              onClick={checkForUpdate}
            >
              检查更新
            </OreButton>
          </div>
          {about?.updateDisabled ? (
            <small className="update-note">
              {about.updateDisabledReason || '当前版本为离线发行版，不支持在线更新。'}
            </small>
          ) : updateInfo && (
            <small className="update-note">
              {updateInfo.disabled
                ? (updateInfo.reason || '当前版本不支持在线更新')
                : updateInfo.available
                  ? `发现 ${updateInfo.behind} 个新提交，请在确认弹窗中选择更新或暂不更新`
                  : `已是最新版本（${updateInfo.current}）`}
            </small>
          )}

          <OreDivider />
          <div className="panel-kicker">ABOUT · 关于</div>
          <div className="about-card">
            <div className="about-title">
              {about?.name || 'AI LaTeX Studio'}
              <span>v{about?.version || '—'}</span>
            </div>
            <p className="about-desc">
              {about?.description || 'AI 驱动的 LaTeX 展示引擎：公式、TikZ 图形与可交互界面。'}
            </p>
            <p className="about-author">
              by {about?.author?.name || 'rtcn'}
              <span>GitHub: {about?.author?.github || 'chinartcn'}</span>
              <span>Gitee: {about?.author?.gitee || 'gitrtcn'}</span>
            </p>
            <div className="about-links">
              <a href={about?.links?.github || 'https://github.com/chinartcn/ai-latex-studio'}
                 target="_blank" rel="noreferrer">GitHub 仓库</a>
              <a href={about?.links?.gitee || 'https://gitee.com/gitrtcn'}
                 target="_blank" rel="noreferrer">Gitee</a>
            </div>
          </div>

          <div className="drawer-actions">
            <OreButton color="secondary" onClick={checkHealth}>重新检测 TeX 引擎</OreButton>
          </div>
          {health && <pre className="health-out">{health}</pre>}
          </>
          )}
        </div>
        <div className="settings-tabs" role="tablist">
          {TABS.map((t) => (
            <button key={t.id} type="button" role="tab"
                    aria-selected={tab === t.id}
                    className={`settings-tab${tab === t.id ? ' on' : ''}`}
                    onClick={() => setTab(t.id)}>
              {t.label}
            </button>
          ))}
          <OreButton variant="hero" disabled={busy} loading={busy} onClick={save}>保存设置</OreButton>
        </div>
      </aside>
      {notice && (
        <UpdateNotice
          info={notice}
          onUpdate={() => { setNotice(null); onClose(); onUpdate?.(); }}
          onClose={() => setNotice(null)}
        />
      )}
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
            <OreButton color="secondary" onClick={onClose}><X size={16} /></OreButton>
          </div>
        </div>
        <pre className="skill-content">{text}</pre>
      </section>
    </>
  );
}
