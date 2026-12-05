import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  answerAsk, createConversation, deleteConversation, getConversation, getHealth, getJob, getSettings,
  listConversations, listJobs, patchConversation, postUiCallback, putSettings, resumeChat, stopChat,
  streamChat, uploadFile,
} from './api.js';
import { MessageRow } from './components/Message.jsx';

/** 只更新最后一条 assistant 消息；如果最后一条不是 assistant，则补一条，避免把输出写进用户消息 */
function patchLastAssistant(setMessages, fn) {
  setMessages((prev) => {
    const last = prev[prev.length - 1];
    if (last && last.role === 'assistant') {
      return prev.map((m, i) => (i === prev.length - 1 ? fn(m) : m));
    }
    return [...prev, fn({
      id: `tmp-a-${Date.now()}`,
      role: 'assistant',
      content: '',
      createdAt: new Date().toISOString(),
      streaming: true,
      tools: [],
    })];
  });
}

/** 轮询直到生成结束，只在结束时一次性载入完整消息，避免覆盖已经流式显示的内容 */
async function syncUntilDone(id, isCurrent, getConv, apply, onWait) {
  onWait?.();
  for (let i = 0; i < 400; i += 1) {
    if (!isCurrent()) return;
    try {
      const conv = await getConv(id);
      if (!isCurrent()) return;
      if (!conv.generating) {
        apply(conv.messages || []);
        return;
      }
    } catch { /* 网络抖动，继续重试 */ }
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
}
import { OreButton, OreDivider, OreSpinner, OreSwitch, OreTag } from './components/Ore.jsx';
import { SettingsDrawer, SkillModal } from './components/SettingsDrawer.jsx';
import { LatexEditor } from './components/LatexEditor.jsx';
import { MemoryModal } from './components/MemoryModal.jsx';

const EXAMPLES = [
  { label: '推导 softmax 梯度', prompt: '用 $$ 推导 softmax 的梯度，并解释每一步' },
  { label: 'TikZ 注意力流程图', prompt: '用 ```LaTeX 画一个 TikZ 流程图：输入 → 注意力 → 输出，带箭头和标注' },
  { label: '画一个神经网络', prompt: '用 ```LaTeX 和 neuralnetwork 宏包画一个 3-4-2 的全连接网络，给每层加标题' },
];

let toastTimer = null;

const jobStatusLabel = (s) => ({
  running: '运行中', done: '已完成', error: '失败', timeout: '超时', interrupted: '已中断',
}[s] || s);

export default function App() {
  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme || 'dark');
  const [health, setHealth] = useState(null);
  const [settings, setSettings] = useState({ model: '', stream: true, hasApiKey: false });
  const [conversations, setConversations] = useState([]);
  const [currentId, setCurrentId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState('');
  const [attachments, setAttachments] = useState([]);
  const [uploading, setUploading] = useState(false);
  const [streaming, setStreaming] = useState(false);
  const [hint, setHint] = useState('');
  const [toastText, setToastText] = useState('');
  const [showSettings, setShowSettings] = useState(false);
  const [showSkill, setShowSkill] = useState(false);
  const [showEditor, setShowEditor] = useState(false);
  const [showMemory, setShowMemory] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [jobs, setJobs] = useState([]);
  const [jobsOpen, setJobsOpen] = useState(false);
  const [jobDetail, setJobDetail] = useState(null);
  const abortRef = useRef(null);
  const attachRef = useRef(null);
  const attachIdRef = useRef(null);
  const endRef = useRef(null);
  const messagesRef = useRef(null);
  const stickToBottom = useRef(true);
  const fileRef = useRef(null);
  const booted = useRef(false);
  const currentIdRef = useRef(null);

  const toast = useCallback((msg) => {
    setToastText(msg);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => setToastText(''), 2600);
  }, []);

  const addFiles = async (files) => {
    const list = [...files].filter(Boolean).slice(0, Math.max(0, 6 - attachments.length));
    if (!list.length) return;
    setUploading(true);
    try {
      const uploaded = await Promise.all(list.map(async (f) => {
        const data = await new Promise((resolve, reject) => {
          const r = new FileReader();
          r.onload = () => resolve(r.result);
          r.onerror = reject;
          r.readAsDataURL(f);
        });
        return uploadFile({ name: f.name, type: f.type, data });
      }));
      setAttachments((prev) => [...prev, ...uploaded].slice(0, 6));
    } catch (e) {
      toast(e.message || '上传失败');
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const removeAttachment = (id) => setAttachments((prev) => prev.filter((a) => a.id !== id));

  const onUiCallback = useCallback(async (widget, action, payload) => {
    try {
      await postUiCallback(widget.id, action, payload);
      toast(widget.mode === 'blocking' ? '已提交，AI 正在继续' : '已提交，将在下次对话交给 AI');
    } catch (e) {
      toast(e.message || '提交失败');
    }
  }, [toast]);

  // 阻塞式提问：把回答提交给服务端，当前这一轮会继续输出
  const onAskAnswer = useCallback(async (ask, text) => {
    if (!ask?.id) { toast('该提问已结束'); return; }
    try {
      await answerAsk(ask.id, text);
      setMessages((prev) => prev.map((m) => (
        m.id === ask.id ? { ...m, ask: { ...m.ask, answered: true, answer: text } } : m
      )));
    } catch (e) {
      toast(e.message || '回答提交失败');
    }
  }, [toast]);

  const toggleTheme = useCallback(() => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    localStorage.setItem('ailatex-theme', next);
    setTheme(next);
  }, []);

  const loadHealth = useCallback(async () => {
    try {
      const h = await getHealth();
      setHealth(h);
      if (!h.ai.configured) setHint('尚未配置 API Key，请在「设置」中填写后再发送。');
    } catch (e) {
      toast(e.message || '服务未连接');
    }
  }, [toast]);

  const loadConversations = useCallback(async () => {
    const list = await listConversations();
    setConversations(list);
    return list;
  }, []);

  /* 刷新后重新接上正在生成的流：先渲染 resume 快照，再消费后续事件 */
  const attachStream = useCallback(async (id) => {
    if (!id || currentIdRef.current !== id) return;
    if (attachRef.current) {
      if (attachIdRef.current === id) return;
      try { attachRef.current.abort(); } catch { /* ignore */ }
      attachRef.current = null;
    }
    const controller = new AbortController();
    attachRef.current = controller;
    attachIdRef.current = id;
    setStreaming(true);
    setHint('正在恢复生成…');
    stickToBottom.current = true;
    let settled = false;
    let gotEvent = false;

    // 某些代理会挂住 SSE 连接：迟迟没有任何事件时主动断开，改为轮询最终结果
    const firstTimer = setTimeout(() => {
      if (!gotEvent && attachRef.current === controller) controller.abort();
    }, 6000);

    const updateLast = (fn) => patchLastAssistant(setMessages, fn);

    try {
      await resumeChat(id, (ev) => {
        // 已经切走或换了连接时，忽略迟到的旧事件
        if (attachIdRef.current !== id) return;
        gotEvent = true;
        clearTimeout(firstTimer);
        if (ev.type === 'resume') {
          setHint('');
          setMessages((prev) => {
            const snapshot = {
              id: `tmp-a-${Date.now()}`,
              role: 'assistant',
              content: ev.full || '',
              reasoning: ev.reasoning || '',
              ui: Array.isArray(ev.ui) ? ev.ui : [],
              math: Array.isArray(ev.math) ? ev.math : [],
              tools: Array.isArray(ev.tools) ? ev.tools : [],
              createdAt: new Date().toISOString(),
              streaming: true,
            };
            const last = prev[prev.length - 1];
            if (last && last.role === 'assistant' && last.streaming) {
              return prev.map((m, i) => (i === prev.length - 1 ? { ...m, ...snapshot, id: m.id } : m));
            }
            return [...prev, snapshot];
          });
        } else if (ev.type === 'delta') {
          updateLast((m) => ({ ...m, content: (m.content || '') + ev.delta }));
        } else if (ev.type === 'reasoning') {
          updateLast((m) => ({ ...m, reasoning: ((m.reasoning || '') + ev.delta).slice(-4000) }));
        } else if (ev.type === 'ui') {
          updateLast((m) => ({ ...m, ui: [...(m.ui || []), ev.widget] }));
        } else if (ev.type === 'math') {
          updateLast((m) => ({ ...m, math: [...(m.math || []), ev.math] }));
        } else if (ev.type === 'tool') {
          updateLast((m) => ({ ...m, tools: [...(m.tools || []), ev.tool] }));
        } else if (ev.type === 'tool_update') {
          updateLast((m) => {
            const list = Array.isArray(m.tools) ? m.tools : [];
            const found = list.some((t) => t.id === ev.tool?.id);
            return {
              ...m,
              tools: found
                ? list.map((t) => (t.id === ev.tool.id ? { ...t, ...ev.tool } : t))
                : [...list, ev.tool],
            };
          });
        } else if (ev.type === 'ui_update') {
          setMessages((prev) => prev.map((m) => (
            m.ui?.length
              ? { ...m, ui: m.ui.map((w) => (w.id === ev.widget?.id ? { ...w, ...ev.widget } : w)) }
              : m
          )));
        } else if (ev.type === 'ask') {
          updateLast(() => ({ ...ev.message, streaming: false }));
        } else if (ev.type === 'ask_answer') {
          setMessages((prev) => prev.map((m) => (
            m.id === ev.id && ev.message ? { ...m, ...ev.message } : m
          )));
        } else if (ev.type === 'ask_timeout') {
          setMessages((prev) => prev.map((m) => (
            m.id === ev.id ? { ...m, ask: { ...m.ask, timedOut: true } } : m
          )));
        } else if (ev.type === 'continue') {
          setMessages((prev) => [...prev, {
            id: `tmp-a-${Date.now()}`,
            role: 'assistant',
            content: '',
            createdAt: new Date().toISOString(),
            streaming: true,
            tools: [],
          }]);
        } else if (ev.type === 'done') {
          settled = true;
          updateLast((m) => ({ ...m, ...ev.message, streaming: false }));
        } else if (ev.type === 'aborted') {
          settled = true;
          setHint('已中断生成');
          setMessages((prev) => prev.map((m) => (m.streaming ? { ...m, streaming: false, interrupted: true } : m)));
        } else if (ev.type === 'error') {
          settled = true;
          setHint(ev.error || '生成失败');
          setMessages((prev) => prev.map((m) => (m.streaming ? { ...m, streaming: false } : m)));
        } else if (ev.type === 'idle') {
          // 连接时生成已经结束，直接读取最新会话
          settled = true;
          getConversation(id).then((conv) => {
            if (attachIdRef.current === id) setMessages(conv.messages || []);
          }).catch(() => {});
        }
      }, controller.signal);
    } catch (e) {
      if (e.name !== 'AbortError') toast(e.message || '恢复生成失败');
    } finally {
      clearTimeout(firstTimer);
      if (attachRef.current === controller) {
        attachRef.current = null;
        attachIdRef.current = null;
        setStreaming(false);
        setHint('');
        void loadConversations();
        // 流异常结束（尤其刷新后）时，轮询到生成结束并载入完整回复
        if (!settled && currentIdRef.current === id) {
          setStreaming(true);
          void syncUntilDone(
            id,
            () => currentIdRef.current === id,
            getConversation,
            (msgs) => {
              if (currentIdRef.current !== id) return;
              setMessages(msgs);
              setStreaming(false);
              setHint('');
            },
            () => setHint('等待生成完成…'),
          );
        }
      }
    }
  }, [loadConversations, toast]);

  const openConversation = useCallback(async (id) => {
    // 先让旧会话的迟到事件失效，再断开前端流；服务端生成不受影响，回来时可重新接上
    currentIdRef.current = null;
    if (attachRef.current) {
      attachRef.current.abort();
      attachRef.current = null;
      attachIdRef.current = null;
    }
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    setStreaming(false);
    const conv = await getConversation(id);
    currentIdRef.current = id;
    setCurrentId(id);
    try { localStorage.setItem('activeConversation', id); } catch { /* ignore */ }
    setMessages(conv.messages || []);
    stickToBottom.current = true;
    setSidebarOpen(false);
    // 若后端仍在生成，接上流继续刷新
    if (conv.generating) setTimeout(() => { void attachStream(id); }, 0);
  }, [attachStream]);

  useEffect(() => {
    if (booted.current) return; // 防止 StrictMode 开发模式下重复建会话
    booted.current = true;
    (async () => {
      await Promise.all([loadHealth(), getSettings().then(setSettings).catch(() => {})]);
      let list = await loadConversations();
      if (!list.length) {
        await createConversation();
        list = await loadConversations();
      }
      let saved = '';
      try { saved = localStorage.getItem('activeConversation') || ''; } catch { /* ignore */ }
      const target = list.find((c) => c.id === saved) || list[0];
      if (target) await openConversation(target.id);
    })().catch((e) => toast(e.message));
  }, []); // 仅挂载时

  useEffect(() => {
    // 用户手动向上翻看历史时不要强制拉回底部，否则生成过程中会被反复拽下去
    if (!stickToBottom.current) return;
    endRef.current?.scrollIntoView({ behavior: streaming ? 'auto' : 'smooth', block: 'end' });
  }, [messages, streaming]);

  // 轮询当前会话的后台任务，聊天框下方显示数量与详情
  useEffect(() => {
    let alive = true;
    let timer;
    const tick = async () => {
      if (!currentId) { setJobs([]); return; }
      try {
        const list = await listJobs(currentId);
        if (alive) setJobs(list);
      } catch { /* 忽略轮询错误 */ }
      if (alive) timer = setTimeout(tick, 2500);
    };
    tick();
    return () => { alive = false; clearTimeout(timer); };
  }, [currentId]);

  const openJob = async (id) => {
    if (jobDetail?.id === id) { setJobDetail(null); return; }
    try {
      setJobDetail(await getJob(id));
    } catch (e) {
      toast(e.message || '读取任务失败');
    }
  };

  const onMessagesScroll = useCallback(() => {
    const el = messagesRef.current;
    if (!el) return;
    stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  }, []);

  const newChat = async () => {
    currentIdRef.current = null;
    if (attachRef.current) {
      attachRef.current.abort();
      attachRef.current = null;
      attachIdRef.current = null;
    }
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    setStreaming(false);
    const c = await createConversation();
    await loadConversations();
    currentIdRef.current = c.id;
    setCurrentId(c.id);
    try { localStorage.setItem('activeConversation', c.id); } catch { /* ignore */ }
    setMessages([]);
    setHint('');
    stickToBottom.current = true;
    setSidebarOpen(false);
  };

  const removeChat = async (id, title) => {
    if (!window.confirm(`删除「${title}」？此操作不可恢复。`)) return;
    await deleteConversation(id);
    const list = await loadConversations();
    if (id === currentId) {
      if (list[0]) await openConversation(list[0].id);
      else {
        const c = await createConversation();
        await loadConversations();
        currentIdRef.current = c.id;
        setCurrentId(c.id);
        try { localStorage.setItem('activeConversation', c.id); } catch { /* ignore */ }
        setMessages([]);
      }
    }
  };

  const renameChat = async (id, oldTitle) => {
    const t = window.prompt('重命名会话', oldTitle);
    if (!t) return;
    await patchConversation(id, t);
    await loadConversations();
  };

  const stopStream = useCallback(() => {
    if (!abortRef.current && !attachRef.current) return;
    if (currentId) void stopChat(currentId).catch(() => {});
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    if (attachRef.current) {
      attachRef.current.abort();
      attachRef.current = null;
      attachIdRef.current = null;
    }
    setStreaming(false);
    setHint('已中断生成');
    setMessages((prev) => prev.map((m) => (m.streaming ? { ...m, streaming: false, interrupted: true } : m)));
  }, [currentId]);

  const send = useCallback(async (raw) => {
    if (streaming) return;
    const content = (raw ?? draft).trim();
    const atts = attachments;
    if (!content && !atts.length) return;
    const controller = new AbortController();
    try {
      let id = currentId;
      if (!id) {
        const c = await createConversation();
        id = c.id;
        currentIdRef.current = id;
        setCurrentId(id);
        try { localStorage.setItem('activeConversation', id); } catch { /* ignore */ }
        await loadConversations();
      }
      setDraft('');
      setHint('');
      setAttachments([]);
      setMessages((prev) => prev.map((m) => (
        m.ask && !m.ask.answered ? { ...m, ask: { ...m.ask, answered: true } } : m
      )));
      const now = new Date().toISOString();
      const userMsg = { id: `tmp-u-${Date.now()}`, role: 'user', content, createdAt: now, attachments: atts };
      const aiMsg = { id: `tmp-a-${Date.now()}`, role: 'assistant', content: '', createdAt: now, streaming: true, tools: [] };
      setMessages((prev) => [...prev, userMsg, aiMsg]);
      setStreaming(true);

      const useStream = Boolean(settings.stream);
      abortRef.current = controller;

      await streamChat(id, content, useStream, (ev) => {
        // 切换会话后旧请求可能仍有迟到事件，不能写进当前会话
        if (currentIdRef.current !== id || abortRef.current !== controller) return;
        if (ev.type === 'start') {
          setMessages((prev) => prev.map((m) => (m.id === userMsg.id ? { ...m, id: ev.user?.id || m.id } : m)));
          void loadConversations();
        } else if (ev.type === 'delta') {
          patchLastAssistant(setMessages, (m) => ({ ...m, content: (m.content || '') + ev.delta }));
        } else if (ev.type === 'reasoning') {
          patchLastAssistant(setMessages, (m) => ({
            ...m,
            reasoning: ((m.reasoning || '') + ev.delta).slice(-4000),
          }));
        } else if (ev.type === 'ui') {
          patchLastAssistant(setMessages, (m) => ({ ...m, ui: [...(m.ui || []), ev.widget] }));
        } else if (ev.type === 'math') {
          patchLastAssistant(setMessages, (m) => ({ ...m, math: [...(m.math || []), ev.math] }));
        } else if (ev.type === 'tool') {
          patchLastAssistant(setMessages, (m) => ({ ...m, tools: [...(m.tools || []), ev.tool] }));
        } else if (ev.type === 'tool_update') {
          patchLastAssistant(setMessages, (m) => {
            const list = Array.isArray(m.tools) ? m.tools : [];
            const found = list.some((t) => t.id === ev.tool?.id);
            return {
              ...m,
              tools: found
                ? list.map((t) => (t.id === ev.tool.id ? { ...t, ...ev.tool } : t))
                : [...list, ev.tool],
            };
          });
        } else if (ev.type === 'ui_update') {
          setMessages((prev) => prev.map((m) => (
            m.ui?.length
              ? { ...m, ui: m.ui.map((w) => (w.id === ev.widget?.id ? { ...w, ...ev.widget } : w)) }
              : m
          )));
        } else if (ev.type === 'ask') {
          patchLastAssistant(setMessages, () => ({ ...ev.message, streaming: false }));
        } else if (ev.type === 'ask_answer') {
          setMessages((prev) => prev.map((m) => (
            m.id === ev.id && ev.message ? { ...m, ...ev.message } : m
          )));
        } else if (ev.type === 'ask_timeout') {
          setMessages((prev) => prev.map((m) => (
            m.id === ev.id ? { ...m, ask: { ...m.ask, timedOut: true } } : m
          )));
        } else if (ev.type === 'continue') {
          // 回答之后开启新的气泡，提问前的文字保留在独立消息里
          setMessages((prev) => [...prev, {
            id: `tmp-a-${Date.now()}`,
            role: 'assistant',
            content: '',
            createdAt: new Date().toISOString(),
            streaming: true,
            tools: [],
          }]);
        } else if (ev.type === 'done') {
          patchLastAssistant(setMessages, (m) => ({
            ...m,
            id: ev.message?.id || m.id,
            content: ev.message?.content || m.content,
            reasoning: ev.message?.reasoning || m.reasoning || '',
            ui: ev.message?.ui || m.ui || [],
            math: ev.message?.math || m.math || [],
            svgs: ev.message?.svgs || m.svgs || [],
            tools: ev.message?.tools || m.tools || [],
            streaming: false,
          }));
        } else if (ev.type === 'error') {
          throw new Error(ev.error);
        }
      }, controller.signal, atts);

      await loadConversations();
    } catch (e) {
      if (e.name === 'AbortError' || currentIdRef.current !== id) return;
      setHint(e.message || String(e));
      toast(e.message || '请求失败');
      // 出错时把流式占位消息收敛成已完成状态，避免一直转圈
      setMessages((prev) => prev.map((m) => (m.streaming ? { ...m, streaming: false } : m)));
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setStreaming(false);
      }
    }
  }, [streaming, draft, attachments, currentId, settings.stream, loadConversations, toast]);

  const onStreamToggle = async (v) => {
    try {
      const next = await putSettings({ STREAM: v });
      setSettings(next);
    } catch (e) { toast(e.message); }
  };

  const texBadge = health?.tex?.ready
    ? { text: `✓ TeX ${health.tex.tex}`, variant: 'informative' }
    : { text: '⚠ TeX 未安装', variant: 'warning' };
  const texTitle = health?.tex?.hint || '检测中…';

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <button className="mobile-menu" onClick={() => setSidebarOpen((v) => !v)} aria-label="会话列表">☰</button>
          <div className="brand-mark">∑</div>
          <div>
            <h1>AI LaTeX Studio <span className="brand-suffix">/ Ore UI</span></h1>
            <p>React · Showdown · KaTeX · TikZ / neuralnetwork → SVG</p>
          </div>
        </div>
        <div className="topbar-actions">
          <OreTag variant={texBadge.variant} outlined className="tex-badge">
            <span title={texTitle}>{texBadge.text}</span>
          </OreTag>
          <OreButton color="secondary" onClick={() => setShowEditor(true)} title="手动编辑 LaTeX 并编译预览">✎ 编辑器</OreButton>
          <OreButton color="secondary" onClick={toggleTheme} ariaLabel="切换白日/黑夜">
            {theme === 'dark' ? '☀ 白日' : '☾ 黑夜'}
          </OreButton>
        </div>
      </header>

      <div className="body">
        {sidebarOpen && <div className="sidebar-backdrop" onClick={() => setSidebarOpen(false)} />}
        <aside className={`sidebar ${sidebarOpen ? 'open' : ''}`}>
          <OreButton variant="hero" onClick={newChat}>＋ 新建对话</OreButton>
          <div className="sidebar-label">会话 <span className="muted">{conversations.length}</span></div>
          <div className="conv-list">
            {conversations.map((c) => (
              <div key={c.id} className={`conv-item ${c.id === currentId ? 'active' : ''}`}
                   onClick={() => openConversation(c.id)}>
                <span className="conv-title">{c.title}</span>
                <button className="conv-menu" title="重命名" onClick={(e) => { e.stopPropagation(); renameChat(c.id, c.title); }}>✎</button>
                <button className="conv-menu" title="删除" onClick={(e) => { e.stopPropagation(); removeChat(c.id, c.title); }}>✕</button>
              </div>
            ))}
          </div>
          <div className="sidebar-label">工具</div>
          <div className="sidebar-tools">
            <OreButton color="secondary" onClick={() => { setSidebarOpen(false); setShowMemory(true); }}>
              🧠 记忆
            </OreButton>
            <OreButton color="secondary" onClick={() => { setSidebarOpen(false); setShowSkill(true); }} title="查看 AI 写作规范">
              skill.md
            </OreButton>
            <OreButton color="secondary" onClick={() => { setSidebarOpen(false); setShowSettings(true); }}>
              ⚙ 设置
            </OreButton>
          </div>
          <OreDivider />
          <div className="sidebar-foot">
            <div>React + Showdown + oreui-web</div>
            <div>会话 <code>data/db.json</code> · 图形缓存 <code>cache/</code></div>
          </div>
        </aside>

        <main className="chat">
          <div className="messages" ref={messagesRef} onScroll={onMessagesScroll}>
            {messages.length === 0 ? (
              <div className="welcome">
                <div className="welcome-icon">∑</div>
                <div className="panel-kicker">AI LATEX STUDIO</div>
                <h2>让公式和图自己画出来</h2>
                <p>直接提问。AI 回复里的 <code>$$...$$</code> 会变成公式，语言标签为 <code>LaTeX</code> 的围栏块会被编译成矢量图；其余 Markdown 由 Showdown 渲染。</p>
                <div className="welcome-examples">
                  {EXAMPLES.map((x) => (
                    <OreButton key={x.label} color="secondary" onClick={() => send(x.prompt)}>{x.label}</OreButton>
                  ))}
                </div>
                <div className="welcome-note">主题：{theme === 'dark' ? '黑夜' : '白日'} · 右上角一键切换</div>
              </div>
            ) : (
              messages.map((m, idx) => {
                const answered = m.ask && messages.slice(idx + 1).some((x) => x.role === 'user');
                const item = answered && !m.ask.answered ? { ...m, ask: { ...m.ask, answered: true } } : m;
                return (
                  <MessageRow key={m.id} message={item} model={settings.model}
                              streaming={Boolean(m.streaming)} toast={toast}
                              onAskAnswer={onAskAnswer}
                              onUiCallback={onUiCallback} theme={theme}
                              collapseLines={settings.collapseLines} />
                );
              })
            )}
            <div ref={endRef} />
          </div>

          <div className="composer">
            <div className="composer-hint">{hint}</div>
            <input ref={fileRef} type="file" multiple hidden
                   accept="image/*,.txt,.md,.markdown,.json,.csv,.log,.tex,.pdf"
                   onChange={(e) => addFiles(e.target.files)} />
            {attachments.length > 0 && (
              <div className="attach-list">
                {attachments.map((a) => (
                  <div className="attach-chip" key={a.id}>
                    {a.type?.startsWith('image/')
                      ? <img src={a.url} alt={a.name} />
                      : <span className="attach-icon">📄</span>}
                    <span className="attach-name" title={a.name}>{a.name}</span>
                    <button className="attach-remove" onClick={() => removeAttachment(a.id)} aria-label="移除附件">×</button>
                  </div>
                ))}
              </div>
            )}
            <textarea
              className="composer-input"
              rows={3}
              value={draft}
              disabled={streaming}
              placeholder="输入消息…  Enter 发送，Shift+Enter 换行"
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }}
            />
            <div className="composer-bar">
              <OreButton color="secondary" onClick={() => fileRef.current?.click()} disabled={streaming || uploading}>
                {uploading ? '上传中…' : '📎 附件'}
              </OreButton>
              <div className="switch-wrap">
                <OreSwitch checked={Boolean(settings.stream)} onChange={onStreamToggle} disabled={streaming} />
                <span>流式输出</span>
              </div>
              <span className="composer-tip">公式与图形在回复结束后自动排版</span>
              {streaming ? (
                <OreButton color="secondary" onClick={stopStream}>■ 停止生成</OreButton>
              ) : (
                <OreButton variant="hero" onClick={() => send()} disabled={uploading} loading={false}>
                  发送 ↵
                </OreButton>
              )}
            </div>
          </div>

          {jobs.length > 0 && (
            <div className="jobs-bar">
              <button className="jobs-toggle" onClick={() => setJobsOpen((v) => !v)}>
                <span className="jobs-count">{jobs.length} 个后台任务</span>
                {jobs.some((j) => j.status === 'running') && (
                  <span className="jobs-running">{jobs.filter((j) => j.status === 'running').length} 个运行中</span>
                )}
                <span className="jobs-caret">{jobsOpen ? '▾' : '▸'}</span>
              </button>
              {jobsOpen && (
                <div className="jobs-panel">
                  <div className="jobs-list">
                    {jobs.map((j) => (
                      <button key={j.id} className={`job-row${jobDetail?.id === j.id ? ' active' : ''}`}
                              onClick={() => openJob(j.id)}>
                        <span className={`job-dot job-${j.status}`} />
                        <span className="job-id">{j.id}</span>
                        <span className={`job-status job-${j.status}`}>{jobStatusLabel(j.status)}</span>
                        <span className="job-time">{j.ms != null ? `${(j.ms / 1000).toFixed(1)}s` : '—'}</span>
                        <span className="job-code">{String(j.code || '').split('\n')[0].slice(0, 70)}</span>
                      </button>
                    ))}
                  </div>
                  {jobDetail && (
                    <div className="job-detail">
                      <div className="job-detail-head">
                        <span className="job-id">{jobDetail.id}</span>
                        <span className={`job-status job-${jobDetail.status}`}>{jobStatusLabel(jobDetail.status)}</span>
                        {jobDetail.exitCode != null && <span>退出码 {jobDetail.exitCode}</span>}
                        {jobDetail.ms != null && <span>{jobDetail.ms} ms</span>}
                        <button className="job-close" onClick={() => setJobDetail(null)}>关闭</button>
                      </div>
                      <pre className="job-pre">{jobDetail.code || ''}</pre>
                      {jobDetail.out ? (
                        <>
                          <div className="job-label">stdout</div>
                          <pre className="job-pre">{jobDetail.out}</pre>
                        </>
                      ) : null}
                      {jobDetail.err ? (
                        <>
                          <div className="job-label">stderr</div>
                          <pre className="job-pre">{jobDetail.err}</pre>
                        </>
                      ) : null}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </main>
      </div>

      <SettingsDrawer open={showSettings} onClose={() => setShowSettings(false)}
                      onSaved={(s) => { setSettings(s); loadHealth(); }} toast={toast} />
      <SkillModal open={showSkill} onClose={() => setShowSkill(false)} toast={toast} />
      <LatexEditor open={showEditor} onClose={() => setShowEditor(false)} toast={toast} />
      <MemoryModal open={showMemory} onClose={() => setShowMemory(false)} toast={toast} />
      <div className={`toast ${toastText ? '' : 'hidden'}`}>{toastText}</div>
      {!health && <div className="boot"><OreSpinner /> 正在连接服务…</div>}
    </div>
  );
}
