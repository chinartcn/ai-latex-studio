import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  answerAsk, closeWidget, compactHistory, createConversation, createFloatWindow, decideShell, deleteConversation,
  emitExtensionEvent, getConversation, getHealth, getJob, getLive,
  getSettings, killJob, listAgents, listAllWindows, listConversations, listJobs, listPublicExtensions, listTrash,
  openWidgetWindow, patchConversation, postUiCallback, putSettings, purgeWidgets,
  resumeChat, restoreWidgets, saveFloat, stopChat, streamChat, trashWidgets, uploadFile, updateWidget,
  applyUpdate, getUpdateStatus, getStartupUpdateCheck,
} from './api.js';
import { MessageRow } from './components/Message.jsx';
import {
  AlertTriangle, AppWindow, Archive, Brain, Check, ChevronDown, ChevronRight,
  Files, FileText, LayoutGrid, Menu, Moon, Paperclip, Pencil, Puzzle,
  RefreshCw, Send, Settings as SettingsIcon, Square, Sun, Trash2, X,
} from 'lucide-react';

/** 同步时以服务端为准，但保留服务端缺失的、本地已经显示过的回答，避免同步后“回答消失” */
function mergeServerMessages(local, server) {
  const fromServer = Array.isArray(server) ? server : [];
  const byId = new Map(fromServer.map((m) => [m.id, m]));
  const used = new Set();
  const out = [];
  for (const m of Array.isArray(local) ? local : []) {
    if (!m || typeof m !== 'object') continue;
    if (byId.has(m.id)) {
      out.push(byId.get(m.id));
      used.add(m.id);
      continue;
    }
    // 本地已有但服务端没有的回答：保留，避免被同步覆盖掉；生成中的草稿也必须保留，否则后续增量没有落点
    if (m.role === 'assistant' && (m.streaming || m.draft || !String(m.id || '').startsWith('tmp-'))) {
      out.push(m);
    }
  }
  for (const m of fromServer) {
    if (!used.has(m.id) && !out.some((x) => x.id === m.id)) out.push(m);
  }
  return out;
}

/** 把 /live 的落盘消息与生成快照合并进当前消息列表；生成中始终保留一条流式占位 */
function mergeLiveMessages(prev, live) {
  let merged = mergeServerMessages(prev, live.messages);
  if (!live.generating) return merged;
  const snap = live.snapshot;
  const snapshot = {
    id: `live-a-${Date.now()}`,
    role: 'assistant',
    content: snap?.full || '',
    reasoning: snap?.reasoning || '',
    ui: snap?.ui || [],
    math: snap?.math || [],
    tools: snap?.tools || [],
    createdAt: new Date().toISOString(),
    streaming: true,
  };
  const last = merged[merged.length - 1];
  if (last && last.role === 'assistant' && (last.streaming || last.draft)) {
    return merged.map((m, i) => (i === merged.length - 1 ? { ...m, ...snapshot, id: m.id } : m));
  }
  return [...merged, snapshot];
}

/** SSE 断开后的兜底：轮询 /live，把快照持续合并进最后一条 assistant，直到生成结束 */
async function pollLiveUntilDone(id, isCurrent, applyLive) {
  for (let i = 0; i < 400; i += 1) {
    if (!isCurrent()) return;
    try {
      const live = await getLive(id);
      if (!isCurrent()) return;
      applyLive(live);
      if (!live.generating) return;
    } catch { /* 网络抖动，继续重试 */ }
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
}

/** 同一个 widget_id 重复渲染时更新已有卡片，避免追加出重复界面 */
function upsertUiWidget(setMessages, widget) {
  if (!widget?.id) return;
  setMessages((prev) => {
    let found = false;
    const next = prev.map((m) => {
      if (!Array.isArray(m.ui) || !m.ui.some((w) => w.id === widget.id)) return m;
      found = true;
      return { ...m, ui: m.ui.map((w) => (w.id === widget.id ? { ...w, ...widget } : w)) };
    });
    if (found) return next;
    const last = prev[prev.length - 1];
    if (last && last.role === 'assistant') {
      return prev.map((m, i) => (i === prev.length - 1 ? { ...m, ui: [...(m.ui || []), widget] } : m));
    }
    return [...prev, {
      id: `tmp-a-${Date.now()}`,
      role: 'assistant',
      content: '',
      createdAt: new Date().toISOString(),
      streaming: true,
      tools: [],
      ui: [widget],
    }];
  });
}

/** 把高频流式增量合并到一帧内更新，避免每个 token 触发整页重渲染 */
function createDeltaBuffer(apply) {
  let content = '';
  let reasoning = '';
  let raf = 0;
  let timer = 0;
  const cancel = () => {
    if (raf) cancelAnimationFrame(raf);
    if (timer) clearTimeout(timer);
    raf = 0;
    timer = 0;
  };
  const flush = () => {
    cancel();
    if (!content && !reasoning) return;
    const c = content;
    const r = reasoning;
    content = '';
    reasoning = '';
    apply(c, r);
  };
  const schedule = () => {
    if (raf) return;
    raf = requestAnimationFrame(flush);
    // 后台标签页 rAF 可能不触发，用定时器兜底
    timer = setTimeout(flush, 80);
  };
  return {
    delta(t) { content += t; schedule(); },
    reasoning(t) { reasoning += t; schedule(); },
    flush,
    reset() { content = ''; reasoning = ''; cancel(); },
  };
}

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

/** 合并服务端推来的悬浮窗状态 */
function mergeFloat(prev, widget, closed = false) {
  if (!widget) return prev;
  if (closed || widget.status === 'closed') return prev.filter((w) => w.id !== widget.id);
  const idx = prev.findIndex((w) => w.id === widget.id);
  if (idx < 0) return [...prev, widget];
  const next = [...prev];
  next[idx] = { ...next[idx], ...widget };
  return next;
}

import { OreButton, OreDivider, OreSpinner, OreSwitch, OreTag } from './components/Ore.jsx';
import { ExtensionsModal, ExtensionSlot } from './components/ExtensionsModal.jsx';
// 弹窗/侧栏面板按需加载，减少首屏 JS
const SettingsDrawer = React.lazy(() => import('./components/SettingsDrawer.jsx').then((m) => ({ default: m.SettingsDrawer })));
const SkillModal = React.lazy(() => import('./components/SettingsDrawer.jsx').then((m) => ({ default: m.SkillModal })));
const LatexEditor = React.lazy(() => import('./components/LatexEditor.jsx').then((m) => ({ default: m.LatexEditor })));
const MemoryModal = React.lazy(() => import('./components/MemoryModal.jsx').then((m) => ({ default: m.MemoryModal })));
const ArtifactsPanel = React.lazy(() => import('./components/ArtifactsPanel.jsx').then((m) => ({ default: m.ArtifactsPanel })));
const FileViewer = React.lazy(() => import('./components/FileViewer.jsx').then((m) => ({ default: m.FileViewer })));
const WorkspaceFiles = React.lazy(() => import('./components/WorkspaceFiles.jsx').then((m) => ({ default: m.WorkspaceFiles })));
const CommandPalette = React.lazy(() => import('./components/CommandPalette.jsx').then((m) => ({ default: m.CommandPalette })));

const EXAMPLES = [
  { label: '推导 softmax 梯度', prompt: '用 $$ 推导 softmax 的梯度，并解释每一步' },
  { label: 'TikZ 注意力流程图', prompt: '用 ```LaTeX 画一个 TikZ 流程图：输入 → 注意力 → 输出，带箭头和标注' },
  { label: '画一个神经网络', prompt: '用 ```LaTeX 和 neuralnetwork 宏包画一个 3-4-2 的全连接网络，给每层加标题' },
];

let toastTimer = null;

const jobStatusLabel = (s) => ({
  running: '运行中', done: '已完成', error: '失败', timeout: '超时', interrupted: '已中断',
}[s] || s);

const agentStatusLabel = (s) => ({
  running: '运行中', done: '已完成', error: '失败', stopped: '已停止',
}[s] || s);

/* 子 agent 面板：状态、轮次、结果、最近输出 */
function AgentsBar({ agents, open, onToggle, detailId, onSelect, onClose }) {
  if (!agents.length) return null;
  const running = agents.filter((a) => a.status === 'running').length;
  const detail = agents.find((a) => a.id === detailId);
  return (
    <div className="jobs-bar agents-bar">
      <div className="bar-head">
        <button className="jobs-toggle" onClick={onToggle}>
          <span className="jobs-count">{agents.length} 个子 agent</span>
          {running > 0 && <span className="jobs-running">{running} 个运行中</span>}
          <span className="jobs-caret">{open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</span>
        </button>
        <button className="bar-close" onClick={onClose} title="关闭子 agent 栏">×</button>
      </div>
      {open && (
        <div className="jobs-panel">
          <div className="jobs-list">
            {agents.map((a) => (
              <button key={a.id} className={`job-row${detailId === a.id ? ' active' : ''}`}
                      onClick={() => onSelect(a.id)}>
                <span className={`job-dot job-${a.status === 'running' ? 'running' : a.status === 'error' ? 'error' : 'done'}`} />
                <span className="job-id">{a.name}</span>
                <span className={`job-status job-${a.status === 'running' ? 'running' : a.status === 'error' ? 'error' : 'done'}`}>
                  {agentStatusLabel(a.status)}
                </span>
                <span className="job-time">{a.rounds}/{a.maxRounds} 轮</span>
                <span className="job-code">{String(a.result || a.output || '…').split('\n')[0].slice(0, 80)}</span>
              </button>
            ))}
          </div>
          {detail && (
            <div className="job-detail">
              <div className="job-detail-head">
                <span className="job-id">{detail.name} · {detail.id}</span>
                <span className="job-status">{agentStatusLabel(detail.status)}</span>
                <span>{detail.rounds}/{detail.maxRounds} 轮</span>
                <button className="job-close" onClick={() => onSelect(detail.id)}>关闭</button>
              </div>
              <div className="job-label">任务</div>
              <pre className="job-pre">{detail.task}</pre>
              <div className="job-label">结果</div>
              <pre className="job-pre">{detail.result || '(运行中)'}</pre>
              {detail.output ? (
                <>
                  <div className="job-label">最近输出</div>
                  <pre className="job-pre">{detail.output}</pre>
                </>
              ) : null}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/* 页面悬浮窗：可拖动，位置持久化，刷新后由服务端恢复 */
/* 把悬浮窗几何限制在可视区域内：尺寸不超过屏幕，位置保证整窗可见（关闭按钮不会被裁掉） */
function clampFloatGeometry(g = {}) {
  const vw = Math.max(1, window.innerWidth || 1024);
  const vh = Math.max(1, window.innerHeight || 768);
  const minW = 240;
  const minH = 160;
  const w = Math.round(Math.min(Math.max(minW, Number(g.w) || 380), vw));
  const h = Math.round(Math.min(Math.max(minH, Number(g.h) || 340), vh));
  const x = Math.round(Math.max(0, Math.min(vw - w, Number(g.x) || 0)));
  const y = Math.round(Math.max(0, Math.min(vh - h, Number(g.y) || 0)));
  return { x, y, w, h };
}

function FloatWindow({ widget, theme, onClose, onMoved, onMinimize, minimized = false, geometry = null }) {
  const saved = (() => {
    try { return JSON.parse(localStorage.getItem(`ailatex-float:${widget.id}`) || 'null'); } catch { return null; }
  })();
  const start = widget.float || saved || {};
  const startGeom = clampFloatGeometry({
    x: start.x ?? (80 + (String(widget.id).charCodeAt(0) % 6) * 36),
    y: start.y ?? 96,
    w: start.w || 380,
    h: start.h || 340,
  });
  const [pos, setPos] = useState(() => ({ x: startGeom.x, y: startGeom.y }));
  const [size, setSize] = useState(() => ({ w: startGeom.w, h: startGeom.h }));
  const posRef = useRef(pos);
  const sizeRef = useRef(size);
  const dragRef = useRef(null);
  const dragCleanupRef = useRef(null);
  const resizeRef = useRef(null);
  const resizeCleanupRef = useRef(null);
  const frameRef = useRef(null);

  // 外部（ore.windows.resize）下发的几何变化：应用到当前位置与尺寸并持久化
  useEffect(() => {
    if (!geometry) return;
    const next = clampFloatGeometry({
      x: geometry.x != null ? geometry.x : posRef.current.x,
      y: geometry.y != null ? geometry.y : posRef.current.y,
      w: geometry.w != null ? geometry.w : sizeRef.current.w,
      h: geometry.h != null ? geometry.h : sizeRef.current.h,
    });
    posRef.current = { x: next.x, y: next.y };
    sizeRef.current = { w: next.w, h: next.h };
    setPos({ x: next.x, y: next.y });
    setSize({ w: next.w, h: next.h });
    try {
      localStorage.setItem(`ailatex-float:${widget.id}`, JSON.stringify(next));
    } catch { /* ignore */ }
  }, [geometry, widget.id]);

  // 屏幕尺寸变化（旋转 / 缩小浏览器窗口）时重新限制悬浮窗，避免关闭按钮被挤出屏幕
  useEffect(() => {
    const onViewportResize = () => {
      const next = clampFloatGeometry({ ...posRef.current, ...sizeRef.current });
      if (next.x !== posRef.current.x || next.y !== posRef.current.y) {
        posRef.current = { x: next.x, y: next.y };
        setPos({ x: next.x, y: next.y });
      }
      if (next.w !== sizeRef.current.w || next.h !== sizeRef.current.h) {
        sizeRef.current = { w: next.w, h: next.h };
        setSize({ w: next.w, h: next.h });
      }
      try {
        localStorage.setItem(`ailatex-float:${widget.id}`, JSON.stringify(next));
      } catch { /* ignore */ }
    };
    window.addEventListener('resize', onViewportResize);
    return () => window.removeEventListener('resize', onViewportResize);
  }, [widget.id]);

  const syncTheme = () => {
    frameRef.current?.contentWindow?.postMessage({ __ore_theme: theme }, '*');
    frameRef.current?.contentWindow?.postMessage({
      __ore_lifecycle: true, action: 'visible', visible: !minimized,
    }, '*');
  };

  // 最小化不销毁 iframe：暂停 widget；关闭（卸载）时才触发 onDestroy
  useEffect(() => {
    const frame = frameRef.current;
    try {
      frame?.contentWindow?.postMessage({
        __ore_lifecycle: true, action: 'visible', visible: !minimized,
      }, '*');
    } catch { /* ignore */ }
  }, [minimized]);

  useEffect(() => {
    const frame = frameRef.current;
    return () => {
      try {
        frame?.contentWindow?.postMessage({ __ore_lifecycle: true, action: 'destroy' }, '*');
      } catch { /* ignore */ }
    };
  }, []);

  const detachDrag = () => {
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', onPointerUp);
    window.removeEventListener('pointercancel', onPointerUp);
    dragCleanupRef.current = null;
  };
  const onPointerDown = (e) => {
    if (dragRef.current) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    dragRef.current = { dx: e.clientX - posRef.current.x, dy: e.clientY - posRef.current.y };
    // 用 window 级监听：指针移出标题栏或划过 iframe 时也能继续拖动
    window.addEventListener('pointermove', onPointerMove, { passive: false });
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    dragCleanupRef.current = detachDrag;
    e.preventDefault();
  };
  const onPointerMove = (e) => {
    if (!dragRef.current) return;
    if (e.cancelable) e.preventDefault();
    const next = {
      x: Math.max(0, Math.min(window.innerWidth - 120, e.clientX - dragRef.current.dx)),
      y: Math.max(0, Math.min(window.innerHeight - 44, e.clientY - dragRef.current.dy)),
    };
    posRef.current = next;
    setPos(next);
  };
  const onPointerUp = () => {
    if (!dragRef.current) return;
    dragRef.current = null;
    detachDrag();
    // 边缘吸附：靠近左右边缘时贴合，避免窗口停在被裁切的位置
    const snap = 28;
    const maxX = Math.max(0, window.innerWidth - size.w);
    let x = posRef.current.x;
    if (x < snap) x = 0;
    else if (x > maxX - snap) x = maxX;
    if (x !== posRef.current.x) {
      posRef.current = { ...posRef.current, x };
      setPos((p) => ({ ...p, x }));
    }
    const geo = { ...posRef.current, ...size };
    try { localStorage.setItem(`ailatex-float:${widget.id}`, JSON.stringify(geo)); } catch { /* ignore */ }
    onMoved?.(widget.id, geo);
  };

  /* 右下角拖拽调整窗口大小，结束后与位置一起持久化 */
  const detachResize = () => {
    window.removeEventListener('pointermove', onResizeMove);
    window.removeEventListener('pointerup', onResizeUp);
    window.removeEventListener('pointercancel', onResizeUp);
    resizeCleanupRef.current = null;
  };
  const onResizeDown = (e) => {
    if (resizeRef.current) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    resizeRef.current = { startX: e.clientX, startY: e.clientY, w: sizeRef.current.w, h: sizeRef.current.h };
    window.addEventListener('pointermove', onResizeMove, { passive: false });
    window.addEventListener('pointerup', onResizeUp);
    window.addEventListener('pointercancel', onResizeUp);
    resizeCleanupRef.current = detachResize;
    e.preventDefault();
    e.stopPropagation();
  };
  const onResizeMove = (e) => {
    if (!resizeRef.current) return;
    if (e.cancelable) e.preventDefault();
    const minW = 240;
    const minH = 160;
    const maxW = Math.max(minW, window.innerWidth - posRef.current.x - 8);
    const maxH = Math.max(minH, window.innerHeight - posRef.current.y - 8);
    const next = {
      w: Math.round(Math.max(minW, Math.min(maxW, resizeRef.current.w + (e.clientX - resizeRef.current.startX)))),
      h: Math.round(Math.max(minH, Math.min(maxH, resizeRef.current.h + (e.clientY - resizeRef.current.startY)))),
    };
    sizeRef.current = next;
    setSize(next);
  };
  const onResizeUp = () => {
    if (!resizeRef.current) return;
    resizeRef.current = null;
    detachResize();
    const geo = { ...posRef.current, ...sizeRef.current };
    try { localStorage.setItem(`ailatex-float:${widget.id}`, JSON.stringify(geo)); } catch { /* ignore */ }
    onMoved?.(widget.id, geo);
  };
  useEffect(() => () => {
    dragCleanupRef.current?.();
    resizeCleanupRef.current?.();
  }, []);

  return (
    <div className="float-window" style={{
      left: `${pos.x}px`, top: `${pos.y}px`, width: `${size.w}px`, height: `${size.h}px`,
      ...(minimized ? { display: 'none' } : {}),
    }}>
      <div className="float-head" onPointerDown={onPointerDown}>
        <span className="float-dot" />
        <span className="float-title" title={widget.title}>{widget.title}</span>
        <span className="float-id">#{String(widget.id || '').slice(0, 6)}</span>
        <button className="float-min" onClick={() => onMinimize?.(widget.id)} title="最小化到 dock" aria-label="最小化">—</button>
        <button className="float-close" onClick={() => onClose?.(widget)} title="关闭悬浮窗" aria-label="关闭">×</button>
      </div>
      <iframe
        ref={frameRef}
        className="float-frame"
        data-widget-id={widget.id}
        title={widget.title}
        sandbox="allow-scripts allow-downloads"
        srcDoc={widget.doc || ''}
        onLoad={syncTheme}
      />
      <div className="float-resize" onPointerDown={onResizeDown} title="拖拽调整大小" aria-label="拖拽调整大小" />
    </div>
  );
}

/* 渲染错误兜底：保持服务端状态，提供重新同步入口 */
class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    this.props.onError?.(error, info);
  }

  retry = () => {
    this.setState({ error: null });
    this.props.onRetry?.();
  };

  render() {
    if (this.state.error) {
      return (
        <div className="render-error">
          <h3>页面渲染出错了</h3>
          <p>消息仍保存在服务端，可以重新同步后继续。</p>
          <pre>{String(this.state.error?.stack || this.state.error?.message || this.state.error)}</pre>
          <div className="render-error-actions">
            <button onClick={this.retry}>从服务端同步</button>
            <button onClick={() => window.location.reload()}>刷新页面</button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}


const formatElapsed = (ms) => {
  const s = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  return `${m}m${String(s % 60).padStart(2, '0')}s`;
};

/* 窗口管理：列出本会话悬浮窗（含已关闭与回收站），支持批量删除 / 恢复 */
function WindowPanel({
  open, closed, trash = [], minimizedIds,
  onFocus, onMinimize, onClose, onReopen, onRestoreAll, onTrash, onRestore, onPurge,
}) {
  const [selected, setSelected] = useState(() => new Set());
  const allIds = useMemo(() => [...open, ...closed, ...trash].map((w) => w.id), [open, closed, trash]);

  useEffect(() => {
    setSelected((prev) => {
      if (!prev.size) return prev;
      const alive = new Set(allIds);
      const next = new Set([...prev].filter((id) => alive.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [allIds]);

  const toggle = (id) => setSelected((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const idsIn = (list) => list.filter((w) => selected.has(w.id)).map((w) => w.id);
  const selectAll = (list) => setSelected((prev) => {
    const next = new Set(prev);
    const allSelected = list.length > 0 && list.every((w) => next.has(w.id));
    list.forEach((w) => { if (allSelected) next.delete(w.id); else next.add(w.id); });
    return next;
  });
  const batchTrash = (list) => {
    const ids = idsIn(list);
    if (!ids.length) return;
    if (!window.confirm(`删除选中的 ${ids.length} 个窗口？删除后可在回收站恢复。`)) return;
    onTrash?.(ids);
    setSelected(new Set());
  };
  const batchRestore = () => {
    const ids = idsIn(trash);
    if (!ids.length) return;
    onRestore?.(ids);
    setSelected(new Set());
  };
  const batchPurge = () => {
    const ids = idsIn(trash);
    if (!ids.length) return;
    if (!window.confirm(`彻底删除选中的 ${ids.length} 个窗口？此操作不可恢复。`)) return;
    onPurge?.(ids);
    setSelected(new Set());
  };

  if (!open.length && !closed.length && !trash.length) {
    return <div className="window-empty">本会话还没有悬浮窗</div>;
  }

  const deletable = [...open, ...closed];
  const deletableSelected = idsIn(deletable);
  const trashSelected = idsIn(trash);
  const deletableAll = deletable.length > 0 && deletable.every((w) => selected.has(w.id));
  const trashAll = trash.length > 0 && trash.every((w) => selected.has(w.id));

  return (
    <div className="window-panel">
      {deletable.length > 0 && (
        <div className="window-batch">
          <label className="window-check-all">
            <input type="checkbox" checked={deletableAll} onChange={() => selectAll(deletable)} />
            全选
          </label>
          <span className="muted">已选 {deletableSelected.length}</span>
          <button className="window-danger" disabled={!deletableSelected.length}
                  onClick={() => batchTrash(deletable)}>删除选中</button>
        </div>
      )}
      {open.length > 0 && (
        <>
          <div className="sidebar-label">已打开 <span className="muted">{open.length}</span></div>
          {open.map((w) => {
            const minimized = minimizedIds.includes(w.id);
            return (
              <div key={w.id} className={`window-row${minimized ? ' is-minimized' : ''}`}>
                <input className="window-check" type="checkbox" checked={selected.has(w.id)}
                       onChange={() => toggle(w.id)} aria-label={`选择 ${w.title}`} />
                <span className={`job-dot ${minimized ? 'job-done' : 'job-running'}`} />
                <span className="window-name" title={w.title}>{w.title}</span>
                <span className="window-state">{minimized ? '最小化' : '显示中'}</span>
                <div className="window-row-actions">
                  {minimized ? (
                    <button onClick={() => onFocus(w.id)} title="恢复窗口">恢复</button>
                  ) : (
                    <button onClick={() => onMinimize(w.id)} title="最小化到 dock">最小化</button>
                  )}
                  <button onClick={() => onClose(w)} title="关闭悬浮窗">关闭</button>
                </div>
              </div>
            );
          })}
          {minimizedIds.length > 0 && (
            <button className="window-restore-all" onClick={onRestoreAll}>全部恢复</button>
          )}
        </>
      )}
      {closed.length > 0 && (
        <>
          <div className="sidebar-label">已关闭 <span className="muted">{closed.length}</span></div>
          {closed.map((w) => (
            <div key={w.id} className="window-row is-closed">
              <input className="window-check" type="checkbox" checked={selected.has(w.id)}
                     onChange={() => toggle(w.id)} aria-label={`选择 ${w.title}`} />
              <span className="job-dot job-done" />
              <span className="window-name" title={w.title}>{w.title}</span>
              <div className="window-row-actions">
                <button onClick={() => onReopen(w.id)} title="重新打开">重新打开</button>
              </div>
            </div>
          ))}
        </>
      )}
      {trash.length > 0 && (
        <>
          <div className="sidebar-label">
            回收站 <span className="muted">{trash.length}</span>
          </div>
          <div className="window-batch">
            <label className="window-check-all">
              <input type="checkbox" checked={trashAll} onChange={() => selectAll(trash)} />
              全选
            </label>
            <span className="muted">已选 {trashSelected.length}</span>
            <button disabled={!trashSelected.length} onClick={batchRestore}>恢复</button>
            <button className="window-danger" disabled={!trashSelected.length}
                    onClick={batchPurge}>彻底删除</button>
          </div>
          {trash.map((w) => (
            <div key={w.id} className="window-row is-trash">
              <input className="window-check" type="checkbox" checked={selected.has(w.id)}
                     onChange={() => toggle(w.id)} aria-label={`选择 ${w.title}`} />
              <span className="window-name" title={w.title}>{w.title}</span>
              <div className="window-row-actions">
                <button onClick={() => onRestore?.([w.id])} title="从回收站恢复">恢复</button>
              </div>
            </div>
          ))}
        </>
      )}
    </div>
  );
}

/* 最小化窗口的 dock */
function WindowDock({ windows, onRestore, onClose }) {
  if (!windows.length) return null;
  return (
    <div className="window-dock">
      {windows.map((w) => (
        <div key={w.id} className="dock-chip" title={w.title}>
          <button className="dock-main" onClick={() => onRestore(w.id)}><AppWindow size={14} /> {w.title}</button>
          <button className="dock-close" onClick={() => onClose(w)} title="关闭">×</button>
        </div>
      ))}
    </div>
  );
}

/* 后台任务内联进度卡 */
function JobInlineCard({ job, onOpen, onCancel }) {
  const running = job.status === 'running';
  const done = job.status === 'done';
  const failed = job.status === 'error' || job.status === 'timeout' || job.status === 'interrupted';
  const elapsed = job.ms != null ? job.ms : (job.startedAt ? Date.now() - new Date(job.startedAt).getTime() : 0);
  return (
    <div className={`job-inline${running ? ' is-running' : done ? ' is-done' : failed ? ' is-failed' : ''}`}>
      <div className="job-inline-head">
        <span className={`job-dot job-${job.status}`} />
        <span className="job-inline-name">{String(job.code || '').split('\n')[0].slice(0, 80) || job.id}</span>
        <span className={`job-status job-${job.status}`}>{jobStatusLabel(job.status)}</span>
        <span className="job-inline-time">{formatElapsed(elapsed)}</span>
        {running && <button className="job-inline-cancel" onClick={() => onCancel(job.id)}>取消</button>}
        <button className="job-inline-open" onClick={() => onOpen(job.id)}>详情</button>
      </div>
      <div className="job-inline-bar">
        <span style={done || failed ? { width: '100%' } : undefined} />
      </div>
    </div>
  );
}

function UpdateOverlay({ job }) {
  const pct = Math.max(0, Math.min(100, Number(job.progress) || 0));
  const logs = Array.isArray(job.logs) ? job.logs : [];
  const logRef = useRef(null);
  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [logs.length]);
  return (
    <div className="update-overlay" role="alertdialog" aria-label="系统更新">
      <div className="update-card">
        <div className="panel-kicker">SYSTEM UPDATE</div>
        <h2>{job.error ? '更新失败' : '正在更新'}</h2>
        <p className="update-msg">{job.message || '准备中…'}</p>
        <div className="update-bar"><span style={{ width: `${job.error ? 100 : pct}%` }} /></div>
        <div className="update-pct">{job.error ? '请检查后重试' : `${pct}%`}</div>
        {job.error
          ? <pre className="update-error">{job.error}</pre>
          : <div className="update-hint">更新期间服务会短暂重启，请勿关闭页面。</div>}
        <div className="update-log-head">
          <span>详细日志</span>
          <span className="update-log-count">{logs.length} 行</span>
        </div>
        <pre className="update-logs" ref={logRef}>
          {logs.length ? logs.join('\n') : '等待日志…'}
        </pre>
      </div>
    </div>
  );
}

/** 启动时自动检查发现新版本：展示详情，由用户选择立即更新或暂不更新 */
function UpdateNotice({ info, onUpdate, onClose }) {
  // 归一化提交列表：清 ANSI 色码 / \r、去空行，避免不同机器 git 配置差异导致详情空白
  const commits = (Array.isArray(info.commits) ? info.commits : [])
    .map((c) => String(c ?? '').replace(/\x1b\[[0-9;]*m/g, '').replace(/\r/g, '').trim())
    .filter(Boolean);
  const current = info.current || '未知';
  const behind = Number(info.behind) || 0;
  return (
    <>
      {/* 遮罩仅用于压暗背景：空白处点击不关闭，避免操作中误关弹窗 */}
      <div className="mask" />
      <section className="modal update-notice" role="dialog" aria-label="发现新版本">
        <div className="drawer-head">
          <div>
            <div className="panel-kicker">UPDATE AVAILABLE</div>
            <h2>发现新版本</h2>
          </div>
          <OreButton color="secondary" onClick={onClose} ariaLabel="暂不更新"><X size={16} /></OreButton>
        </div>
        <div className="update-notice-body">
          <p className="update-notice-summary">
            当前提交 <code>{current}</code>，远程 <code>{info.upstream || 'origin'}</code> 领先 <b>{behind}</b> 个提交
            {info.version ? `（v${info.version}）` : ''}。
          </p>
          <div className="panel-kicker">COMMITS · 更新详情（{commits.length}）</div>
          {commits.length ? (
            <ul className="update-commits">
              {commits.map((c, i) => <li key={i}>{c}</li>)}
            </ul>
          ) : (
            <p className="update-commits-empty">
              未能读取提交明细（behind={behind}）。可稍后在「设置 → 检查更新」重试，或运行 last update 更新。
            </p>
          )}
        </div>
        <div className="update-notice-actions">
          <OreButton variant="hero" onClick={onUpdate}>立即更新</OreButton>
          <OreButton color="secondary" onClick={onClose}>暂不更新</OreButton>
        </div>
      </section>
    </>
  );
}

export default function App() {
  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme || 'dark');
  const [health, setHealth] = useState(null);
  const [settings, setSettings] = useState({ model: '', stream: true, hasApiKey: false });
  const [conversations, setConversations] = useState([]);
  const [currentId, setCurrentId] = useState(null);
  const [messages, setMessages] = useState([]);
  // 长对话默认只渲染最近几条，避免几十轮消息撑长滚动容器；展开后显示全部
  const [showAllMessages, setShowAllMessages] = useState(false);
  const replaceTargetRef = useRef(null);
  const [draft, setDraft] = useState('');
  const [attachments, setAttachments] = useState([]);
  const [uploading, setUploading] = useState(false);
  const [streaming, setStreaming] = useState(false);
  const [hint, setHint] = useState('');
  const [toastText, setToastText] = useState('');
  const [showSettings, setShowSettings] = useState(false);
  const [updateJob, setUpdateJob] = useState(null);
  const [updateNotice, setUpdateNotice] = useState(null);
  const [showSkill, setShowSkill] = useState(false);
  const [showEditor, setShowEditor] = useState(false);
  const [showMemory, setShowMemory] = useState(false);
  const [fileViewer, setFileViewer] = useState(null);
  const [showExtensions, setShowExtensions] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [jobs, setJobs] = useState([]);
  const [jobDetail, setJobDetail] = useState(null);
  const [agentsList, setAgentsList] = useState([]);
  const [agentsOpen, setAgentsOpen] = useState(false);
  const [agentsBarHidden, setAgentsBarHidden] = useState(false);
  const [agentDetailId, setAgentDetailId] = useState(null);
  const [floatWins, setFloatWins] = useState([]);
  const [allWins, setAllWins] = useState([]);
  const [trashWins, setTrashWins] = useState([]);
  const [minimizedIds, setMinimizedIds] = useState([]);
  // 由 ore.windows.resize 触发的几何覆盖（仅显式缩放时更新，避免轮询覆盖拖拽结果）
  const [floatGeom, setFloatGeom] = useState({});
  const [sidebarTab, setSidebarTab] = useState('chats');
  const [artifactsFullscreen, setArtifactsFullscreen] = useState(false);
  const [showPalette, setShowPalette] = useState(false);
  const [showPlusMenu, setShowPlusMenu] = useState(false);
  const [topMenuOpen, setTopMenuOpen] = useState(false);
  const [extCommands, setExtCommands] = useState([]);
  const [extTopbar, setExtTopbar] = useState({ pinned: [], hide: [] });
  const [showAllConversations, setShowAllConversations] = useState(false);
  const [editorSource, setEditorSource] = useState('');
  const [editorSplit, setEditorSplit] = useState(false);
  const [shellAsk, setShellAsk] = useState(null);
  const [extUi, setExtUi] = useState([]);
  const liveInfoRef = useRef({});
  const floatIdsRef = useRef([]);
  const floatWinsRef = useRef([]);
  const allWinsRef = useRef([]);
  const minimizedIdsRef = useRef([]);
  const floatGeomRef = useRef({});
  const uiCallbackRef = useRef(null);
  const pageActionRef = useRef(null);
  const abortRef = useRef(null);
  const attachRef = useRef(null);
  const attachIdRef = useRef(null);
  const endRef = useRef(null);
  const messagesRef = useRef(null);
  const stickToBottom = useRef(true);
  const fileRef = useRef(null);
  const booted = useRef(false);
  const currentIdRef = useRef(null);
  const latestMessagesRef = useRef(messages);
  const latestStreamingRef = useRef(streaming);
  const sendRef = useRef(null);
  // 脚本错误自动回传给 AI 修复：每个组件最多自动尝试 2 次，避免渲染失败时无限循环
  const scriptFixRef = useRef({});
  latestMessagesRef.current = messages;
  latestStreamingRef.current = streaming;

  const toast = useCallback((msg) => {
    setToastText(msg);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => setToastText(''), 2600);
  }, []);

  // 向所有页面内嵌界面广播页面事件
  const emitPageEvent = useCallback((event, payload) => {
    document.querySelectorAll('iframe.widget-frame, iframe.float-frame').forEach((frame) => {
      try { frame.contentWindow?.postMessage({ __ore_page_event: true, event, payload }, '*'); } catch { /* ignore */ }
    });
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
      if (action === '__script_error') {
        // 阻塞式组件会唤醒当前回合；非阻塞组件在生成结束后报错，需要主动新开一轮交给 AI
        if (widget.mode === 'blocking') {
          toast('界面脚本出错，已反馈给 AI');
          return;
        }
        if (latestStreamingRef.current) {
          toast('界面脚本出错，当前生成结束后可手动让 AI 修复');
          return;
        }
        const stat = scriptFixRef.current[widget.id] || { count: 0, firstAt: Date.now() };
        if (Date.now() - stat.firstAt > 10 * 60 * 1000) {
          stat.count = 0;
          stat.firstAt = Date.now();
        }
        if (stat.count >= 2) {
          toast('界面脚本多次出错，请手动让 AI 修复');
          return;
        }
        stat.count += 1;
        scriptFixRef.current[widget.id] = stat;
        const message = String(payload?.message || '未知错误');
        const stack = String(payload?.stack || '').trim().slice(0, 1500);
        const prompt = `[界面脚本错误] render_ui 组件 ${widget.id} 渲染失败：${message}`
          + (stack ? `\n\n堆栈：\n${stack}` : '')
          + `\n\n请定位原因，并用 render_ui 传 widget_id="${widget.id}" 重新渲染修复。`
          + '修复前先确认 data 字段存在、DOM 查询结果非空，不要重复原错误。';
        toast('界面脚本出错，正在让 AI 自动修复');
        setTimeout(() => { void sendRef.current?.(prompt); }, 0);
        return;
      }
      toast(widget.mode === 'blocking' ? '已提交，AI 正在继续' : '已提交，将在下次对话交给 AI');
    } catch (e) {
      toast(e.message || '提交失败');
    }
  }, [toast]);

  // 检查更新后：拉取、按需构建、重启服务，并轮询进度直到新进程就绪
  const startUpdate = useCallback(async () => {
    setUpdateJob({ active: true, phase: 'pulling', message: '正在拉取最新代码…', progress: 15, logs: [] });
    try {
      const r = await applyUpdate();
      if (r && r.ok === false) throw new Error(r.error || '无法开始更新');
    } catch (e) {
      setUpdateJob((prev) => ({ ...(prev || {}), active: true, error: e.message || '更新失败', progress: 100 }));
      return;
    }
    const started = Date.now();
    const poll = setInterval(async () => {
      if (Date.now() - started > 15 * 60 * 1000) {
        clearInterval(poll);
        setUpdateJob((j) => ({ ...(j || {}), error: '更新超时，请手动检查服务' }));
        return;
      }
      try {
        const st = await getUpdateStatus();
        if (st.phase === 'error') {
          clearInterval(poll);
          setUpdateJob((prev) => ({ ...(prev || {}), active: true, error: st.error || st.message || '更新失败', progress: 100, logs: Array.isArray(st.logs) ? st.logs : (prev?.logs || []) }));
          return;
        }
        const progress = st.phase === 'building' ? 60
          : st.phase === 'restarting' ? 88
            : st.phase === 'done' ? 100 : 30;
        setUpdateJob((prev) => ({
          ...(prev || {}), active: true, phase: st.phase,
          message: st.message || prev?.message || '正在更新…', progress,
          uiChanged: st.uiChanged,
          logs: Array.isArray(st.logs) ? st.logs : (prev?.logs || []),
        }));
        if (st.phase === 'done') {
          clearInterval(poll);
          setTimeout(() => setUpdateJob(null), 1500);
        }
      } catch {
        // 服务已经退出，进入重启等待：轮询 health 一旦恢复就刷新页面
        clearInterval(poll);
        setUpdateJob((j) => ({ ...(j || {}), phase: 'restarting', message: '服务重启中，等待连接…', progress: 92 }));
        const waitStart = Date.now();
        const wait = setInterval(async () => {
          try {
            const r = await fetch('/api/health', { cache: 'no-store' });
            if (r.ok) {
              clearInterval(wait);
              setUpdateJob((j) => ({ ...(j || {}), message: '更新完成，正在刷新页面…', progress: 100 }));
              setTimeout(() => location.reload(), 700);
              return;
            }
          } catch { /* 继续等待 */ }
          if (Date.now() - waitStart > 3 * 60 * 1000) {
            clearInterval(wait);
            setUpdateJob((j) => ({ ...(j || {}), error: '服务重启超时，请手动检查' }));
          }
        }, 1000);
      }
    }, 1200);
  }, []);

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

  // 已启用扩展注入的 UI 槽位；AI 创建扩展后几秒内自动出现
  const loadExtUi = useCallback(async () => {
    try {
      const list = await listPublicExtensions();
      const arr = Array.isArray(list) ? list : [];
      setExtUi(arr.flatMap((e) => e.ui || []));
      setExtCommands(arr.flatMap((e) => (e.commands || []).map((c) => ({ ...c, extId: e.id, extName: e.name }))));
      const pinned = new Set();
      const hide = new Set();
      for (const e of arr) {
        for (const id of e.topbar?.pinned || []) pinned.add(id);
        for (const id of e.topbar?.hide || []) hide.add(id);
      }
      setExtTopbar({ pinned: [...pinned], hide: [...hide] });
    } catch { /* 扩展不影响主流程 */ }
  }, []);

  // 点击顶栏菜单外部时收起
  useEffect(() => {
    if (!topMenuOpen) return undefined;
    const onDown = (e) => {
      if (!e.target?.closest?.('.top-menu')) setTopMenuOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [topMenuOpen]);

  /* 刷新后重新接上正在生成的流：先渲染 resume 快照，再消费后续事件 */
  const attachStream = useCallback(async (id) => {
    if (!id || currentIdRef.current !== id) return;
    if (attachRef.current) {
      if (attachIdRef.current === id) return;
      try { attachRef.current.abort(); } catch { /* ignore */ }
      attachRef.current = null;
    }
    // 恢复流成为唯一消费者，避免与仍在进行的发送流同时写消息
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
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
    const buf = createDeltaBuffer((c, r) => updateLast((m) => ({
      ...m,
      content: c ? (m.content || '') + c : m.content,
      reasoning: r ? ((m.reasoning || '') + r).slice(-4000) : m.reasoning,
    })));

    try {
      await resumeChat(id, (ev) => {
        // 已经切走或换了连接时，忽略迟到的旧事件
        if (attachIdRef.current !== id) return;
        gotEvent = true;
        if (ev.type === 'resume') buf.reset();
        else if (ev.type !== 'delta' && ev.type !== 'reasoning') buf.flush();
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
            if (last && last.role === 'assistant' && (last.streaming || last.draft)) {
              return prev.map((m, i) => (i === prev.length - 1 ? { ...m, ...snapshot, id: m.id } : m));
            }
            return [...prev, snapshot];
          });
        } else if (ev.type === 'delta') {
          buf.delta(ev.delta);
        } else if (ev.type === 'reasoning') {
          buf.reasoning(ev.delta);
        } else if (ev.type === 'ui') {
          upsertUiWidget(setMessages, ev.widget);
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
        } else if (ev.type === 'window') {
          setFloatWins((prev) => mergeFloat(prev, ev.widget, Boolean(ev.closed)));
        } else if (ev.type === 'ask') {
          updateLast(() => ({ ...ev.message, streaming: false }));
        } else if (ev.type === 'shell_ask') {
          setShellAsk({ id: ev.id, command: ev.command, mode: ev.mode, title: ev.title, kind: ev.kind });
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
      if (attachIdRef.current === id) buf.flush(); else buf.reset();
      clearTimeout(firstTimer);
      if (attachRef.current === controller) {
        attachRef.current = null;
        attachIdRef.current = null;
        setStreaming(false);
        setHint('');
        void loadConversations();
        // 流异常结束（尤其刷新后）时，轮询 /live 并持续写入快照，避免看起来卡住不输出
        if (!settled && currentIdRef.current === id) {
          setStreaming(true);
          void pollLiveUntilDone(
            id,
            () => currentIdRef.current === id,
            (live) => {
              if (currentIdRef.current !== id) return;
              setMessages((prev) => mergeLiveMessages(prev, live));
              setStreaming(Boolean(live.generating));
              setHint(live.generating ? '等待生成完成…' : '');
            },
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
      await Promise.all([loadHealth(), getSettings().then((s) => setSettings((prev) => ({ ...prev, ...s }))).catch(() => {}), loadExtUi()]);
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
    if (!stickToBottom.current) return undefined;
    const el = messagesRef.current;
    if (!el) return undefined;
    const raf = requestAnimationFrame(() => {
      el.scrollTo({ top: el.scrollHeight, behavior: streaming ? 'auto' : 'smooth' });
    });
    return () => cancelAnimationFrame(raf);
  }, [messages, streaming]);

  // 轮询已启用扩展的 UI 槽位，便于 AI 创建扩展后界面自动出现
  useEffect(() => {
    const timer = setInterval(() => { void loadExtUi(); }, 5000);
    return () => clearInterval(timer);
  }, [loadExtUi]);

  // 启动时读取服务端自动检查的更新结果；检查未完成（pending）则继续轮询
  useEffect(() => {
    let timer = null;
    let cancelled = false;
    let tries = 0;
    const poll = async () => {
      if (cancelled) return;
      try {
        const r = await getStartupUpdateCheck();
        if (cancelled) return;
        if (r?.available) { setUpdateNotice(r); return; }
        if (r && !r.pending) return; // 已是最新 / 已禁用 / 检查失败：不再轮询
      } catch { /* 服务未就绪，继续重试 */ }
      if (tries < 20) {
        tries += 1;
        timer = setTimeout(poll, 2000);
      }
    };
    timer = setTimeout(poll, 1500);
    return () => { cancelled = true; clearTimeout(timer); };
  }, []);

  // 关闭后若子 agent 清空，则允许下次重新显示
  useEffect(() => { if (!agentsList.length) setAgentsBarHidden(false); }, [agentsList.length]);

  // 全局事件流：后台任务/扩展推送 widget 数据时，实时转给对应 iframe
  useEffect(() => {
    const es = new EventSource('/api/events');
    es.onmessage = (e) => {
      let ev;
      try { ev = JSON.parse(e.data); } catch { return; }
      if (ev.type !== 'widget_update' || !ev.widget?.id) return;
      const w = ev.widget;
      setMessages((prev) => prev.map((m) => {
        if (!Array.isArray(m.ui) || !m.ui.some((x) => x.id === w.id)) return m;
        return { ...m, ui: m.ui.map((x) => (x.id === w.id ? { ...x, ...w } : x)) };
      }));
      setFloatWins((prev) => (prev.some((x) => x.id === w.id) ? mergeFloat(prev, w) : prev));
      const frames = [...document.querySelectorAll('iframe[data-widget-id]')]
        .filter((f) => f.getAttribute('data-widget-id') === w.id);
      for (const f of frames) {
        try {
          f.contentWindow?.postMessage({ __ore_widget_push: true, widgetId: w.id, data: w.data, widget: w }, '*');
        } catch { /* ignore */ }
      }
    };
    return () => es.close();
  }, []);

  // 轮询当前会话的后台任务，聊天框下方显示数量与详情
  useEffect(() => {
    let alive = true;
    let timer;
    const tick = async () => {
      if (!currentId) { setJobs([]); return; }
      try {
        const list = await listJobs(currentId);
        if (alive) setJobs(Array.isArray(list) ? list : []);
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

  // 轮询子 agent 与页面悬浮窗：刷新后由服务端状态恢复
  useEffect(() => {
    let alive = true;
    let timer;
    const tick = async () => {
      if (!currentId) { setAgentsList([]); setFloatWins([]); setAllWins([]); setTrashWins([]); return; }
      // 接口相互独立：其中一个失败不应拖累其他状态
      const [agentRes, windowRes, trashRes] = await Promise.allSettled([
        listAgents(currentId), listAllWindows(currentId), listTrash(currentId),
      ]);
      if (alive) {
        if (agentRes.status === 'fulfilled' && Array.isArray(agentRes.value)) setAgentsList(agentRes.value);
        if (windowRes.status === 'fulfilled' && Array.isArray(windowRes.value)) {
          const all = windowRes.value;
          setAllWins(all);
          setFloatWins(all.filter((w) => w.status !== 'closed' && w.placement === 'float'));
        }
        if (trashRes.status === 'fulfilled' && Array.isArray(trashRes.value)) setTrashWins(trashRes.value);
      }
      if (alive) timer = setTimeout(tick, 2500);
    };
    tick();
    return () => { alive = false; clearTimeout(timer); };
  }, [currentId]);

  // 从服务端权威状态恢复：消息、子 agent、悬浮窗与生成快照
  const syncLive = useCallback(async (id) => {
    const convId = id || currentIdRef.current || currentId;
    if (!convId) return;
    try {
      const live = await getLive(convId);
      if (currentIdRef.current !== convId) return;
      setMessages((prev) => mergeLiveMessages(prev, live));
      setAgentsList(live.agents || []);
      setFloatWins(live.windows || []);
      if (live.generating) {
        setStreaming(true);
        // 同步即重建唯一的恢复流：停掉旧的发送/恢复流，避免残留连接不再产出事件
        if (attachRef.current) {
          try { attachRef.current.abort(); } catch { /* ignore */ }
          attachRef.current = null;
        }
        attachIdRef.current = null;
        if (abortRef.current) {
          abortRef.current.abort();
          abortRef.current = null;
        }
        setTimeout(() => { void attachStream(convId); }, 0);
      } else {
        setStreaming(false);
        setHint('');
      }
      toast('已从服务端同步');
    } catch (e) {
      toast(e.message || '同步失败');
    }
  }, [currentId, attachStream, toast]);

  // 手动压缩工具调用历史：立即删除最近 10 轮之外的调用明细
  const compactHistoryNow = useCallback(async () => {
    const convId = currentIdRef.current || currentId;
    if (!convId) return;
    try {
      const r = await compactHistory(convId);
      if (r?.removed) {
        const live = await getLive(convId);
        if (currentIdRef.current === convId) setMessages((prev) => mergeLiveMessages(prev, live));
      }
      toast(r?.removed
        ? `已压缩 ${r.removed} 次工具调用明细（保留最近 ${r.keepRounds} 轮）`
        : '没有可压缩的工具调用明细');
    } catch (e) {
      toast(e.message || '压缩失败');
    }
  }, [currentId, toast]);

  const closeFloat = useCallback(async (widget) => {
    setFloatWins((prev) => prev.filter((w) => w.id !== widget.id));
    try { await closeWidget(widget.id); } catch (e) { toast(e.message || '关闭失败'); }
  }, [toast]);

  const moveFloat = useCallback((id, geo) => {
    saveFloat(id, geo).catch(() => {});
  }, []);

  /* ---------------- 窗口管理：最小化 / 恢复 / 重新打开 ---------------- */
  const minimizeFloat = useCallback((id) => {
    setMinimizedIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
  }, []);
  const restoreFloat = useCallback((id) => {
    setMinimizedIds((prev) => prev.filter((x) => x !== id));
  }, []);
  const restoreAllFloats = useCallback(() => setMinimizedIds([]), []);
  const reopenFloat = useCallback(async (id) => {
    try {
      const w = await openWidgetWindow(id);
      setFloatWins((prev) => mergeFloat(prev, w));
      setMinimizedIds((prev) => prev.filter((x) => x !== id));
      setAllWins((prev) => prev.map((x) => (x.id === id ? { ...x, ...w } : x)));
      toast('已重新打开窗口');
    } catch (e) {
      toast(e.message || '打开失败');
    }
  }, [toast]);

  /* ---------------- 窗口回收站：批量删除 / 恢复 / 彻底删除 ---------------- */
  const refreshWindowLists = useCallback(async () => {
    const cid = currentIdRef.current;
    if (!cid) return;
    const [windowRes, trashRes] = await Promise.allSettled([listAllWindows(cid), listTrash(cid)]);
    if (windowRes.status === 'fulfilled' && Array.isArray(windowRes.value)) {
      setAllWins(windowRes.value);
      setFloatWins(windowRes.value.filter((w) => w.status !== 'closed' && w.placement === 'float'));
    }
    if (trashRes.status === 'fulfilled' && Array.isArray(trashRes.value)) setTrashWins(trashRes.value);
  }, []);

  const trashFloatWins = useCallback(async (ids) => {
    if (!ids?.length) return;
    try {
      await trashWidgets(ids);
      const set = new Set(ids);
      setMinimizedIds((prev) => prev.filter((id) => !set.has(id)));
      setFloatWins((prev) => prev.filter((w) => !set.has(w.id)));
      await refreshWindowLists();
      toast(`已移入回收站（${ids.length} 个）`);
    } catch (e) {
      toast(e.message || '删除失败');
    }
  }, [refreshWindowLists, toast]);

  const restoreFloatWins = useCallback(async (ids) => {
    if (!ids?.length) return;
    try {
      await restoreWidgets(ids);
      await refreshWindowLists();
      toast(`已恢复 ${ids.length} 个窗口`);
    } catch (e) {
      toast(e.message || '恢复失败');
    }
  }, [refreshWindowLists, toast]);

  const purgeFloatWins = useCallback(async (ids) => {
    if (!ids?.length) return;
    try {
      await purgeWidgets(ids);
      await refreshWindowLists();
      toast(`已彻底删除 ${ids.length} 个窗口`);
    } catch (e) {
      toast(e.message || '删除失败');
    }
  }, [refreshWindowLists, toast]);

  const closedFloatWins = allWins.filter((w) => w.status === 'closed' && w.placement === 'float');
  const minimizedWins = floatWins.filter((w) => minimizedIds.includes(w.id));
  const visibleFloatWins = floatWins.filter((w) => !minimizedIds.includes(w.id));
  // 内联进度卡只展示运行中与最近 10 分钟内结束的任务，避免历史任务占满消息流
  const inlineJobs = jobs.filter((j) => (
    j.status === 'running'
    || (j.finishedAt && Date.now() - new Date(j.finishedAt).getTime() < 10 * 60 * 1000)
  ));

  /* ---------------- 后台任务取消 + 完成通知 ---------------- */
  const cancelJob = useCallback(async (id) => {
    try {
      await killJob(id);
      toast('已请求取消任务');
      const list = await listJobs(currentIdRef.current || currentId);
      setJobs(Array.isArray(list) ? list : []);
    } catch (e) {
      toast(e.message || '取消失败');
    }
  }, [currentId, toast]);

  const jobStatusRef = useRef(new Map());
  useEffect(() => {
    const prev = jobStatusRef.current;
    for (const j of jobs) {
      const before = prev.get(j.id);
      const finished = ['done', 'error', 'timeout', 'interrupted'].includes(j.status);
      if (before === 'running' && finished) {
        const title = `后台任务${j.status === 'done' ? '完成' : '结束'}`;
        const body = `${String(j.code || '').split('\n')[0].slice(0, 60)}${j.ms != null ? ` · ${formatElapsed(j.ms)}` : ''}`;
        toast(`${title}：${body}`);
        try {
          if ('Notification' in window && Notification.permission === 'granted') {
            const n = new Notification(title, { body });
            n.onclick = () => { try { window.focus(); } catch { /* ignore */ } n.close(); };
          }
        } catch { /* 通知失败不影响主流程 */ }
      }
      prev.set(j.id, j.status);
    }
  }, [jobs, toast]);

  /* ---------------- 消息操作 ---------------- */
  const regenerateMessage = useCallback(async (message) => {
    if (latestStreamingRef.current) { toast('正在生成中，请稍后再试'); return; }
    const list = latestMessagesRef.current;
    const idx = list.findIndex((m) => m.id === message.id);
    let userMsg = null;
    for (let i = idx - 1; i >= 0; i -= 1) {
      if (list[i].role === 'user') { userMsg = list[i]; break; }
    }
    if (!userMsg) { toast('找不到对应的用户消息'); return; }
    // 用原提问重新生成：替换该提问及其后续内容，避免重复出现同一个问题
    void sendRef.current?.(userMsg.content, { replaceMessageId: userMsg.id });
  }, [toast]);

  const editResendMessage = useCallback((message) => {
    replaceTargetRef.current = message.id;
    setDraft(String(message.content || ''));
    toast('已填入输入框，发送后将替换原提问');
    document.querySelector('.composer-input')?.focus();
  }, [toast]);

  const fixWithAI = useCallback((prompt) => {
    if (latestStreamingRef.current) { toast('正在生成中，请稍后再试'); return; }
    void sendRef.current?.(prompt);
  }, [toast]);

  const sendToEditor = useCallback((source) => {
    setEditorSource(String(source || ''));
    setEditorSplit(true);
    setShowEditor(true);
  }, []);

  /* ---------------- 命令面板 ---------------- */
  useEffect(() => {
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && (e.key === 'k' || e.key === 'K')) {
        e.preventDefault();
        setShowPalette((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  /* ---------------- 虚拟键盘适配 ---------------- */
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return undefined;
    const apply = () => {
      document.documentElement.style.setProperty('--app-vh', `${Math.round(vv.height)}px`);
      const kb = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
      document.documentElement.style.setProperty('--kb-inset', `${kb}px`);
      document.body.classList.toggle('kb-open', kb > 120);
      if (kb > 120) stickToBottom.current = true;
    };
    apply();
    vv.addEventListener('resize', apply);
    vv.addEventListener('scroll', apply);
    return () => {
      vv.removeEventListener('resize', apply);
      vv.removeEventListener('scroll', apply);
      document.documentElement.style.removeProperty('--app-vh');
      document.documentElement.style.removeProperty('--kb-inset');
      document.body.classList.remove('kb-open');
    };
  }, []);

  const paletteCommands = useMemo(() => {
    const base = [
      { id: 'new-chat', title: '新建对话', group: '会话', hint: 'N', run: () => { void newChat(); } },
      { id: 'toggle-theme', title: '切换白日 / 黑夜主题', group: '外观', run: toggleTheme },
      { id: 'open-artifacts', title: '打开产物面板（全屏）', group: '面板', run: () => { setSidebarTab('artifacts'); setSidebarOpen(false); setArtifactsFullscreen(true); } },
      { id: 'open-windows', title: '打开窗口管理', group: '面板', run: () => { setSidebarTab('windows'); setSidebarOpen(true); } },
      { id: 'open-files', title: '浏览工作区文件并运行（.canvas / .math / LaTeX）', group: '面板', run: () => { setSidebarTab('files'); setSidebarOpen(true); } },
      { id: 'open-editor', title: '打开 LaTeX 编辑器', group: '面板', run: () => { setEditorSplit(false); setShowEditor(true); } },
      { id: 'split-editor', title: '编辑器分屏（聊天 + 实时预览）', group: '面板', run: () => { setEditorSplit(true); setShowEditor(true); } },
      { id: 'open-extensions', title: '管理扩展', group: '面板', run: () => setShowExtensions(true) },
      { id: 'open-settings', title: '打开设置', group: '面板', run: () => setShowSettings(true) },
      { id: 'open-memory', title: '打开记忆', group: '面板', run: () => setShowMemory(true) },
      { id: 'sync', title: '从服务端同步状态', group: '操作', run: () => { void syncLive(); } },
      { id: 'compact-history', title: '压缩工具调用历史（保留最近 10 轮）', group: '操作', run: () => { void compactHistoryNow(); } },
    ];
    const ext = extCommands.map((c) => ({
      id: `ext:${c.extId}:${c.id || c.title}`,
      title: c.title,
      description: c.description || `扩展 ${c.extName || c.extId}`,
      group: `扩展 · ${c.extName || c.extId}`,
      run: () => {
        if (c.prompt) { if (streaming) { toast('正在生成中，请稍后再试'); return; } void send(c.prompt); return; }
        void emitExtensionEvent(c.extId, {
          conversationId: currentId,
          action: c.action || c.id || c.title,
          payload: { source: 'command-palette' },
        }).catch((e) => toast(e.message || '扩展命令执行失败'));
      },
    }));
    return [...base, ...ext];
  }, [extCommands, toggleTheme, syncLive, compactHistoryNow, currentId, streaming, toast]);

  // 供界面内 ore.pageInfo() 读取当前页面信息
  liveInfoRef.current = {
    conversationId: currentId,
    title: conversations.find((c) => c.id === currentId)?.title || '',
    generating: streaming,
    messageCount: messages.length,
    theme,
    agents: agentsList.map((a) => ({ id: a.id, name: a.name, status: a.status, rounds: a.rounds })),
    windows: floatWins.map((w) => ({ id: w.id, title: w.title })),
  };
  floatIdsRef.current = floatWins.map((w) => w.id);
  floatWinsRef.current = floatWins;
  allWinsRef.current = allWins;
  minimizedIdsRef.current = minimizedIds;
  floatGeomRef.current = floatGeom;
  uiCallbackRef.current = onUiCallback;

  useEffect(() => {
    const onMessage = (e) => {
      const d = e.data;
      if (!d) return;
      // 扩展 iframe 的 ore.* 调用：requestAI / openWindow / pageAction / emit / getInfo
      if (d.__ore_ext === true) {
        const fromExt = [...document.querySelectorAll('iframe.ext-slot')]
          .some((f) => f.contentWindow === e.source);
        if (!fromExt) return;
        const done = (result) => e.source?.postMessage({ __ore_ext_result: true, id: d.id, result }, '*');
        const fail = (err) => e.source?.postMessage({
          __ore_ext_result: true, id: d.id, error: err?.message || String(err),
        }, '*');
        let call;
        if (d.method === 'requestAI') {
          call = pageActionRef.current?.('requestAI', { text: d.payload?.text });
        } else if (d.method === 'emit') {
          call = pageActionRef.current?.('emitExtEvent', {
            extId: d.extId || '', action: d.payload?.action, payload: d.payload?.payload,
          });
        } else if (d.method === 'pageAction') {
          const extPayload = { ...(d.payload?.payload || {}) };
          if (d.extId && extPayload.extId == null) extPayload.extId = d.extId;
          call = pageActionRef.current?.(d.payload?.action, extPayload);
        } else {
          call = pageActionRef.current?.(d.method, { ...(d.payload || {}), extId: d.extId || '' });
        }
        Promise.resolve(call).then(done).catch(fail);
        return;
      }
      if (d.__ore_widget !== true) return;
      // 脚本错误回传给 AI 修复（内联组件 WidgetCard 也会上报，服务端会去重）
      if (d.type === 'error') {
        uiCallbackRef.current?.({ id: d.widgetId, mode: 'nonblocking' }, '__script_error', {
          message: d.message, stack: d.stack, version: d.version,
        });
        return;
      }
      // 悬浮窗没有内联 WidgetCard，回调统一在这里转交给 AI
      if (d.type === 'callback') {
        if (floatIdsRef.current.includes(d.widgetId)) {
          uiCallbackRef.current?.({ id: d.widgetId, mode: 'nonblocking' }, d.action, d.payload);
        }
        return;
      }
      if (d.type === 'widget_message') {
        void pageActionRef.current?.('postMessage', {
          targetWidgetId: d.targetWidgetId,
          fromWidgetId: d.widgetId,
          action: d.action,
          payload: d.payload,
        });
        return;
      }
      if (d.type === 'page_action') {
        Promise.resolve(pageActionRef.current?.(d.action, d.payload))
          .then((result) => {
            e.source?.postMessage({ __ore_page_result: true, id: d.id, result: result || { ok: true } }, '*');
          })
          .catch((err) => {
            e.source?.postMessage({
              __ore_page_result: true, id: d.id, result: { ok: false, error: err?.message || String(err) },
            }, '*');
          });
        return;
      }
      if (d.type !== 'page_info') return;
      try {
        e.source?.postMessage({ __ore_page: true, id: d.id, info: { ...liveInfoRef.current, ts: Date.now() } }, '*');
      } catch { /* ignore */ }
    };

    // 界面首次加载时补发一次页面快照
    const onLoad = (e) => {
      const el = e.target;
      if (!(el instanceof HTMLIFrameElement)) return;
      if (!el.classList.contains('widget-frame') && !el.classList.contains('float-frame')) return;
      setTimeout(() => {
        try {
          el.contentWindow?.postMessage({
            __ore_page_event: true, event: 'page:init', payload: { ...liveInfoRef.current, ts: Date.now() },
          }, '*');
        } catch { /* ignore */ }
      }, 80);
    };

    window.addEventListener('message', onMessage);
    document.addEventListener('load', onLoad, true);
    return () => {
      window.removeEventListener('message', onMessage);
      document.removeEventListener('load', onLoad, true);
    };
  }, []);

  // 页面事件订阅源
  useEffect(() => { emitPageEvent('theme:change', { theme }); }, [theme, emitPageEvent]);
  useEffect(() => {
    emitPageEvent('conversation:change', {
      id: currentId,
      title: conversations.find((c) => c.id === currentId)?.title || '',
    });
  }, [currentId, conversations, emitPageEvent]);
  useEffect(() => { emitPageEvent('generate', { generating: streaming }); }, [streaming, emitPageEvent]);
  useEffect(() => {
    emitPageEvent('message', { count: messages.length, role: messages[messages.length - 1]?.role || null });
  }, [messages.length, emitPageEvent]);
  useEffect(() => {
    emitPageEvent('agents:update', {
      agents: agentsList.map((a) => ({ id: a.id, name: a.name, status: a.status, rounds: a.rounds })),
    });
  }, [agentsList, emitPageEvent]);
  useEffect(() => {
    emitPageEvent('windows:update', {
      windows: floatWins.map((w) => ({ id: w.id, title: w.title })),
    });
  }, [floatWins, emitPageEvent]);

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

  const send = useCallback(async (raw, opts) => {
    if (streaming) return;
    const content = (raw ?? draft).trim();
    const atts = attachments;
    if (!content && !atts.length) return;
    const controller = new AbortController();
    let id = currentId;
    let buf = null;
    try {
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
      // 编辑重发：先移除原提问及之后的消息，服务端也会同步截断，避免出现两个提问
      const replaceMessageId = String(opts?.replaceMessageId || replaceTargetRef.current || '');
      replaceTargetRef.current = null;
      if (replaceMessageId) {
        setMessages((prev) => {
          const at = prev.findIndex((m) => m.id === replaceMessageId);
          return at >= 0 ? prev.slice(0, at) : prev;
        });
      }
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
      buf = createDeltaBuffer((c, r) => patchLastAssistant(setMessages, (m) => ({
        ...m,
        content: c ? (m.content || '') + c : m.content,
        reasoning: r ? ((m.reasoning || '') + r).slice(-4000) : m.reasoning,
      })));

      await streamChat(id, content, useStream, (ev) => {
        // 切换会话后旧请求可能仍有迟到事件，不能写进当前会话
        if (currentIdRef.current !== id || abortRef.current !== controller) return;
        if (ev.type !== 'delta' && ev.type !== 'reasoning') buf.flush();
        if (ev.type === 'start') {
          setMessages((prev) => prev.map((m) => (m.id === userMsg.id ? { ...m, id: ev.user?.id || m.id } : m)));
          void loadConversations();
        } else if (ev.type === 'delta') {
          buf.delta(ev.delta);
        } else if (ev.type === 'reasoning') {
          buf.reasoning(ev.delta);
        } else if (ev.type === 'ui') {
          upsertUiWidget(setMessages, ev.widget);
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
        } else if (ev.type === 'window') {
          setFloatWins((prev) => mergeFloat(prev, ev.widget, Boolean(ev.closed)));
        } else if (ev.type === 'ask') {
          patchLastAssistant(setMessages, () => ({ ...ev.message, streaming: false }));
        } else if (ev.type === 'shell_ask') {
          setShellAsk({ id: ev.id, command: ev.command, mode: ev.mode, title: ev.title, kind: ev.kind });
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
      }, controller.signal, atts, replaceMessageId);

      await loadConversations();
    } catch (e) {
      if (e.name === 'AbortError' || currentIdRef.current !== id) return;
      setHint(e.message || String(e));
      toast(e.message || '请求失败');
      // 出错时把流式占位消息收敛成已完成状态，避免一直转圈
      setMessages((prev) => prev.map((m) => (m.streaming ? { ...m, streaming: false } : m)));
    } finally {
      if (buf) {
        if (abortRef.current === controller && currentIdRef.current === id) buf.flush();
        else buf.reset();
      }
      if (abortRef.current === controller) {
        abortRef.current = null;
        setStreaming(false);
      }
    }
  }, [streaming, draft, attachments, currentId, settings.stream, loadConversations, toast]);
  sendRef.current = send;

  // 页面修改钩子：界面通过 ore.pageAction(action, payload) 请求修改页面
  const handlePageAction = useCallback(async (action, payload) => {
    switch (action) {
      case 'getInfo':
        return { ok: true, info: { ...liveInfoRef.current, ts: Date.now() } };
      case 'scrollBottom':
        stickToBottom.current = true;
        endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
        return { ok: true };
      case 'setDraft':
        setDraft(String(payload?.text ?? ''));
        return { ok: true };
      case 'requestAI': {
        const text = String(payload?.text ?? '').trim();
        if (!text) return { ok: false, error: '消息为空' };
        if (streaming) return { ok: false, error: '正在生成中，请稍后再试' };
        // 不等待整轮生成结束，扩展页面可以立即继续
        void send(text);
        return { ok: true, started: true };
      }
      case 'sendMessage': {
        const text = String(payload?.text ?? '').trim();
        if (!text) return { ok: false, error: '消息为空' };
        if (streaming) return { ok: false, error: '正在生成中，请稍后' };
        await send(text);
        return { ok: true };
      }
      case 'setTheme': {
        const want = String(payload?.theme || 'toggle');
        const cur = document.documentElement.dataset.theme || 'dark';
        const next = want === 'toggle' ? (cur === 'dark' ? 'light' : 'dark') : want;
        if (next === 'dark' || next === 'light') {
          document.documentElement.dataset.theme = next;
          localStorage.setItem('ailatex-theme', next);
          setTheme(next);
        }
        return { ok: true, theme: next };
      }
      case 'openSettings':
        setShowSettings(true);
        return { ok: true };
      case 'openEditor': {
        if (payload?.source) {
          setEditorSource(String(payload.source));
          setEditorSplit(true);
        }
        setShowEditor(true);
        return { ok: true };
      }
      case 'openFile': {
        const f = {
          path: String(payload?.path || '').replace(/^file:/, '').replace(/^workspace\//, ''),
          url: String(payload?.url || ''),
          content: payload?.content != null ? String(payload.content) : null,
          name: String(payload?.name || ''),
          mime: String(payload?.mime || ''),
          size: Number(payload?.size) || 0,
        };
        if (!f.path && !f.url && f.content == null) {
          return { ok: false, error: '缺少可查看的文件（path / url / content）' };
        }
        setFileViewer(f);
        return { ok: true };
      }
      // widget 级持久化：沙箱 iframe 无同源 storage，由宿主按 会话+widgetId 隔离保存
      case 'widgetStore': {
        const op = String(payload?.op || 'get');
        const key = String(payload?.key || '');
        const widgetId = String(payload?.widgetId || '');
        const shared = payload?.scope === 'shared';
        const prefix = shared ? 'ore:store:shared:' : `ore:store:${currentId || 'global'}:${widgetId}:`;
        try {
          if (op === 'get') {
            const raw = localStorage.getItem(prefix + key);
            return raw == null ? { ok: true, found: false } : { ok: true, found: true, value: JSON.parse(raw) };
          }
          if (op === 'set') {
            localStorage.setItem(prefix + key, JSON.stringify(payload?.value === undefined ? null : payload.value));
            return { ok: true };
          }
          if (op === 'remove') {
            localStorage.removeItem(prefix + key);
            return { ok: true };
          }
          if (op === 'keys') {
            const keys = [];
            for (let i = 0; i < localStorage.length; i += 1) {
              const k = localStorage.key(i);
              if (k && k.startsWith(prefix)) keys.push(k.slice(prefix.length));
            }
            return { ok: true, keys };
          }
          return { ok: false, error: '未知存储操作' };
        } catch (e) {
          return { ok: false, error: e.message || String(e) };
        }
      }
      case 'openMemory':
        setShowMemory(true);
        return { ok: true };
      case 'openSkill':
        setShowSkill(true);
        return { ok: true };
      case 'openLink': {
        const raw = String(payload?.url || '').trim();
        let target = '';
        try {
          const u = new URL(raw, window.location.href);
          if (!/^https?:$/.test(u.protocol)) return { ok: false, error: '仅支持 http/https 链接' };
          target = u.href;
        } catch {
          return { ok: false, error: '链接无效' };
        }
        // 用 <a> 触发比 window.open 更不容易被弹窗拦截（调用来自 iframe 的 postMessage）
        const a = document.createElement('a');
        a.href = target;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        document.body.appendChild(a);
        a.click();
        a.remove();
        return { ok: true, url: target };
      }
      case 'openWindow': {
        const widgetId = String(payload?.widgetId || payload?.id || '');
        const w = widgetId
          ? await openWidgetWindow(widgetId)
          : await createFloatWindow({
            conversationId: currentId,
            extId: payload?.extId || '',
            title: payload?.title || (payload?.extId ? `扩展 ${payload.extId}` : '扩展窗口'),
            html: payload?.html || '',
            js: payload?.js || '',
            data: payload?.data || {},
            float: payload?.float || null,
          });
        setFloatWins((prev) => mergeFloat(prev, w));
        return { ok: true, widgetId: w?.id, widget: w };
      }
      case 'emitExtEvent': {
        const extId = String(payload?.extId || '');
        if (!extId) return { ok: false, error: '缺少扩展 id' };
        await emitExtensionEvent(extId, {
          conversationId: currentId,
          action: String(payload?.action || ''),
          payload: payload?.payload ?? null,
        });
        return { ok: true };
      }
      case 'updateWidget': {
        const id = String(payload?.widgetId || payload?.id || '');
        if (!id) return { ok: false, error: '缺少 widgetId' };
        const patch = {};
        for (const key of ['data', 'html', 'js', 'title', 'status']) {
          if (payload?.[key] !== undefined) patch[key] = payload[key];
        }
        const w = await updateWidget(id, patch);
        return { ok: true, widget: w };
      }
      case 'notify': {
        const title = String(payload?.title || '通知');
        const body = String(payload?.body || '');
        try {
          if (!('Notification' in window)) {
            toast(`${title}${body ? `：${body}` : ''}`);
            return { ok: false, error: '浏览器不支持通知' };
          }
          let perm = Notification.permission;
          if (perm === 'default') perm = await Notification.requestPermission();
          if (perm !== 'granted') {
            toast(`${title}${body ? `：${body}` : ''}`);
            return { ok: false, error: '通知权限未开启' };
          }
          const n = new Notification(title, { body });
          const key = String(payload?.action || payload?.onClick || '');
          n.onclick = () => {
            try { window.focus(); } catch { /* ignore */ }
            n.close();
            if (key) {
              for (const f of document.querySelectorAll('iframe.ext-slot, iframe[data-widget-id]')) {
                try { f.contentWindow?.postMessage({ __ore_notify_click: true, key }, '*'); } catch { /* ignore */ }
              }
            }
          };
          return { ok: true };
        } catch (e) {
          return { ok: false, error: e?.message || String(e) };
        }
      }
      case 'clipboard.write': {
        await navigator.clipboard.writeText(String(payload?.text ?? ''));
        return { ok: true };
      }
      case 'clipboard.read': {
        return { ok: true, text: await navigator.clipboard.readText() };
      }
      case 'download': {
        // widget / 扩展 iframe 里 <a download> 可能被 sandbox 拦截，统一由宿主页面触发下载
        let blob;
        if (payload?.url) {
          const resp = await fetch(String(payload.url), { cache: 'no-store' });
          if (!resp.ok) throw new Error(`下载失败：HTTP ${resp.status}`);
          blob = await resp.blob();
          if (payload?.mime && !blob.type) blob = new Blob([blob], { type: String(payload.mime) });
        } else {
          const isBuffer = payload?.buffer != null;
          blob = new Blob(
            [isBuffer ? payload.buffer : String(payload?.text ?? '')],
            { type: payload?.mime || (isBuffer ? 'application/octet-stream' : 'text/plain;charset=utf-8') },
          );
        }
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = String(payload?.filename || 'download.txt');
        a.style.display = 'none';
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 2000);
        return { ok: true };
      }
      case 'pickFile': {
        const files = await new Promise((resolve) => {
          const input = document.createElement('input');
          input.type = 'file';
          input.accept = String(payload?.accept || '');
          input.multiple = Boolean(payload?.multiple);
          input.style.display = 'none';
          input.onchange = () => resolve([...input.files]);
          document.body.appendChild(input);
          input.click();
          input.remove();
        });
        if (!files.length) return { ok: false, cancelled: true, error: '未选择文件' };
        const out = [];
        for (const f of files.slice(0, 6)) {
          const data = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result || ''));
            reader.onerror = () => reject(reader.error);
            reader.readAsDataURL(f);
          });
          const r = await uploadFile({ name: f.name, type: f.type, data });
          out.push({ ...r, path: r.url || '' });
        }
        return { ok: true, files: out, path: out[0]?.path || '', absPath: out[0]?.absPath || '' };
      }
      case 'postMessage': {
        const target = String(payload?.targetWidgetId || '');
        if (!target) return { ok: false, error: '缺少 targetWidgetId' };
        const frames = [...document.querySelectorAll('iframe[data-widget-id]')]
          .filter((f) => f.getAttribute('data-widget-id') === target);
        for (const f of frames) {
          try {
            f.contentWindow?.postMessage({
              __ore_widget_msg: true,
              fromWidgetId: String(payload?.fromWidgetId || payload?.extId || ''),
              action: String(payload?.action || ''),
              payload: payload?.payload ?? null,
            }, '*');
          } catch { /* ignore */ }
        }
        return { ok: true, targets: frames.length };
      }
      case 'listWindows': {
        const all = Boolean(payload?.all);
        const src = all ? allWinsRef.current : floatWinsRef.current;
        const mins = minimizedIdsRef.current;
        return {
          ok: true,
          windows: src.map((w) => ({
            id: w.id,
            title: w.title,
            status: w.status,
            placement: w.placement || 'float',
            float: w.float || null,
            minimized: mins.includes(w.id),
          })),
        };
      }
      case 'resizeWindow': {
        const id = String(payload?.id || payload?.widgetId || '');
        if (!id) return { ok: false, error: '缺少窗口 id' };
        const target = floatWinsRef.current.find((w) => w.id === id)
          || allWinsRef.current.find((w) => w.id === id);
        if (!target) return { ok: false, error: '窗口不存在' };
        if (target.status === 'closed') return { ok: false, error: '窗口已关闭' };
        const base = { ...(floatGeomRef.current[id] || target.float || {}) };
        const pick = (aliases) => {
          for (const a of aliases) {
            if (payload?.[a] !== undefined && Number.isFinite(Number(payload[a]))) return Number(payload[a]);
          }
          return undefined;
        };
        const clamp = (v, min, max) => Math.round(Math.max(min, Math.min(max, v)));
        const w = pick(['w', 'width']);
        const h = pick(['h', 'height']);
        const x = pick(['x', 'left']);
        const y = pick(['y', 'top']);
        if (w !== undefined) base.w = clamp(w, 240, Math.max(240, window.innerWidth));
        if (h !== undefined) base.h = clamp(h, 160, Math.max(160, window.innerHeight));
        if (x !== undefined) base.x = clamp(x, 0, Math.max(0, window.innerWidth - 120));
        if (y !== undefined) base.y = clamp(y, 0, Math.max(0, window.innerHeight - 44));
        if (base.w === undefined) base.w = 380;
        if (base.h === undefined) base.h = 340;
        if (base.x !== undefined) base.x = clamp(base.x, 0, Math.max(0, window.innerWidth - base.w));
        if (base.y !== undefined) base.y = clamp(base.y, 0, Math.max(0, window.innerHeight - 44));
        setFloatGeom((prev) => ({ ...prev, [id]: base }));
        setFloatWins((prev) => prev.map((w2) => (w2.id === id ? { ...w2, float: base } : w2)));
        setAllWins((prev) => prev.map((w2) => (w2.id === id ? { ...w2, float: base } : w2)));
        saveFloat(id, base).catch(() => {});
        return { ok: true, id, float: base };
      }
      case 'closeWindow': {
        const id = String(payload?.id || payload?.widget_id || '');
        if (!id) return { ok: false, error: '缺少 id' };
        setFloatWins((prev) => prev.filter((w) => w.id !== id));
        await closeWidget(id);
        return { ok: true };
      }
      case 'refresh':
      case 'sync':
        await syncLive();
        return { ok: true };
      default:
        return { ok: false, error: `未知页面操作：${action}` };
    }
  }, [send, streaming, syncLive, currentId, toast]);

  pageActionRef.current = handlePageAction;

  const onStreamToggle = async (v) => {
    try {
      const next = await putSettings({ STREAM: v });
      setSettings((prev) => ({ ...prev, ...next }));
    } catch (e) { toast(e.message); }
  };

  // 工具条模型下拉：选项来自活动供应商拉取的模型列表，切换即写入 OPENAI_MODEL
  const onModelChange = async (e) => {
    const v = e.target.value;
    if (!v || v === settings.model) return;
    setSettings((prev) => ({ ...prev, model: v }));
    try {
      const next = await putSettings({ OPENAI_MODEL: v });
      setSettings((prev) => ({ ...prev, ...next }));
    } catch (err) { toast(err.message); }
  };

  const onShellDecision = useCallback(async (approved) => {
    const ask = shellAsk;
    setShellAsk(null);
    if (!ask?.id) return;
    try {
      await decideShell(ask.id, approved);
    } catch (e) {
      toast(e.message || '提交失败');
    }
  }, [shellAsk, toast]);

  const texBadge = health?.tex?.ready
    ? { text: <><Check size={13} /> TeX {health.tex.tex}</>, variant: 'informative' }
    : { text: <><AlertTriangle size={13} /> TeX 未安装</>, variant: 'warning' };
  const texTitle = health?.tex?.hint || '检测中…';

  // 顶栏动作：默认固定 同步 / 编辑器 / 命令面板，其余收进「菜单」；扩展可通过 manifest.topbar 调整
  const topActions = [
    { id: 'sync', label: <><RefreshCw size={14} /> 同步</>, title: '从服务端重新载入消息、子 agent 与悬浮窗', run: () => { void syncLive(); } },
    { id: 'editor', label: <><Pencil size={14} /> 编辑器</>, title: '手动编辑 LaTeX 并编译预览', run: () => setShowEditor(true) },
    { id: 'palette', label: '⌘K', title: '命令面板 (Ctrl/⌘ + K)', run: () => setShowPalette(true) },
    { id: 'windows', label: <><AppWindow size={14} /> 窗口</>, title: '查看和管理所有悬浮窗', run: () => { setSidebarTab('windows'); setSidebarOpen(true); } },
    { id: 'artifacts', label: <><LayoutGrid size={14} /> 产物</>, title: '查看本会话产物', run: () => { setSidebarTab('artifacts'); setSidebarOpen(true); setArtifactsFullscreen(false); } },
    { id: 'files', label: <><Files size={14} /> 文件</>, title: '浏览工作区文件，运行 .canvas / .math / LaTeX', run: () => { setSidebarTab('files'); setSidebarOpen(true); } },
    { id: 'theme', label: theme === 'dark' ? <><Sun size={14} /> 白日</> : <><Moon size={14} /> 黑夜</>, title: '切换白日/黑夜', run: toggleTheme },
    { id: 'memory', label: <><Brain size={14} /> 记忆</>, title: '长期记忆', run: () => setShowMemory(true) },
    { id: 'compact', label: <><Archive size={14} /> 压缩历史</>, title: '手动压缩工具调用历史，仅保留最近 10 轮明细', run: () => { void compactHistoryNow(); } },
    { id: 'skill', label: 'skill.md', title: '查看 AI 写作规范', run: () => setShowSkill(true) },
    { id: 'extensions', label: <><Puzzle size={14} /> 扩展</>, title: '管理扩展与钩子', run: () => setShowExtensions(true) },
    { id: 'settings', label: <><SettingsIcon size={14} /> 设置</>, title: '打开设置', run: () => setShowSettings(true) },
  ];
  const pinnedIds = new Set(['sync', 'editor', 'palette', ...(extTopbar.pinned || [])]);
  for (const id of extTopbar.hide || []) pinnedIds.delete(id);
  const pinnedActions = topActions.filter((a) => pinnedIds.has(a.id));
  const menuActions = topActions.filter((a) => !pinnedIds.has(a.id));
  const runTopAction = (action) => { setTopMenuOpen(false); action.run?.(); };

  // 会话列表默认只显示最近 10 条；当前会话若在更早的位置，用它在末尾替换第 10 条
  const visibleConversations = (() => {
    if (showAllConversations || conversations.length <= 10) return conversations;
    const idx = conversations.findIndex((c) => c.id === currentId);
    if (idx < 10) return conversations.slice(0, 10);
    return [...conversations.slice(0, 9), conversations[idx]];
  })();
  const hiddenConvCount = conversations.length - visibleConversations.length;

  const insertArtifact = (item) => {
    setSidebarOpen(false);
    if (!item) return;
    if (item.kind === 'file') {
      void send(`请查看我刚上传的文件：${item.title}（${item.source?.url || ''}）`);
    } else {
      void send(`请使用 reuse_artifact 重新展示产物 ${item.id}`);
    }
  };

  // 切换会话时重置折叠状态与「编辑重发」目标
  useEffect(() => {
    setShowAllMessages(false);
    replaceTargetRef.current = null;
  }, [currentId]);

  const MESSAGE_FOLD_LIMIT = 8;
  const hiddenMessageCount = !showAllMessages && messages.length > MESSAGE_FOLD_LIMIT
    ? messages.length - MESSAGE_FOLD_LIMIT : 0;
  const visibleMessages = hiddenMessageCount
    ? messages.slice(messages.length - MESSAGE_FOLD_LIMIT)
    : messages;
  const messageOffset = messages.length - visibleMessages.length;

  // 标记「提问之后已经出现过用户消息」——一次 O(n) 反向扫描，避免每帧 O(n²)
  const hasLaterUser = useMemo(() => {
    const flags = new Array(messages.length);
    let seenUser = false;
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      flags[i] = seenUser;
      if (messages[i].role === 'user') seenUser = true;
    }
    return flags;
  }, [messages]);

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <button className="mobile-menu" onClick={() => setSidebarOpen((v) => !v)} aria-label="会话列表"><Menu size={18} /></button>
          <div className="brand-mark">∑</div>
          <div>
            <h1>AI LaTeX Studio <span className="brand-suffix">/ Ore UI</span></h1>
            <p>React · Showdown · KaTeX · TikZ / neuralnetwork → SVG</p>
          </div>
        </div>
        <div className="topbar-actions">
          <ExtensionSlot slot="topbar.actions" items={extUi} />
          <OreTag variant={texBadge.variant} outlined className="tex-badge">
            <span title={texTitle}>{texBadge.text}</span>
          </OreTag>
          {pinnedActions.map((a) => (
            <OreButton key={a.id} color="secondary" onClick={() => runTopAction(a)} title={a.title}>{a.label}</OreButton>
          ))}
          <div className="top-menu">
            <OreButton color="secondary" onClick={() => setTopMenuOpen((v) => !v)}
                       title="更多操作" ariaLabel="更多操作">⋯ 菜单</OreButton>
            {topMenuOpen && (
              <div className="top-menu-panel">
                {menuActions.length === 0 ? (
                  <div className="top-menu-empty">没有更多操作</div>
                ) : menuActions.map((a) => (
                  <button key={a.id} className="top-menu-item" onClick={() => runTopAction(a)} title={a.title}>
                    <span>{a.label}</span>
                    {a.title && <span className="top-menu-desc">{a.title}</span>}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </header>

      <div className="body">
        {sidebarOpen && !artifactsFullscreen && <div className="sidebar-backdrop" onClick={() => setSidebarOpen(false)} />}
        <aside className={`sidebar ${sidebarOpen ? 'open' : ''}`}>
          <OreButton variant="hero" onClick={newChat}>＋ 新建对话</OreButton>
          <div className="side-tabs">
            <button className={sidebarTab === 'chats' ? 'active' : ''} onClick={() => setSidebarTab('chats')}>会话</button>
            <button className={sidebarTab === 'artifacts' ? 'active' : ''}
                    onClick={() => { setSidebarTab('artifacts'); setArtifactsFullscreen(false); }}>产物</button>
            <button className={sidebarTab === 'windows' ? 'active' : ''} onClick={() => setSidebarTab('windows')}>
              窗口{floatWins.length ? ` ${floatWins.length}` : ''}
            </button>
            <button className={sidebarTab === 'files' ? 'active' : ''} onClick={() => setSidebarTab('files')}
                    title="浏览工作区文件，可运行 .canvas / .math / LaTeX">
              文件
            </button>
          </div>
          {sidebarTab === 'chats' && (
            <>
              <div className="sidebar-label">会话 <span className="muted">{conversations.length}</span></div>
              <div className="conv-list">
                {conversations.length > 10 && (
                  <button className="conv-more" onClick={() => setShowAllConversations((v) => !v)}>
                    {showAllConversations
                      ? '收起更早的会话'
                      : `查看更多（还有 ${hiddenConvCount} 条更早的会话）`}
                  </button>
                )}
                {visibleConversations.map((c) => (
                  <div key={c.id} className={`conv-item ${c.id === currentId ? 'active' : ''}`}
                       onClick={() => openConversation(c.id)}>
                    <span className="conv-title">{c.title}</span>
                    <button className="conv-menu" title="重命名" onClick={(e) => { e.stopPropagation(); renameChat(c.id, c.title); }}><Pencil size={14} /></button>
                    <button className="conv-menu" title="删除" onClick={(e) => { e.stopPropagation(); removeChat(c.id, c.title); }}><X size={14} /></button>
                  </div>
                ))}
              </div>
              <div className="sidebar-label">工具</div>
              <div className="sidebar-tools">
                <OreButton color="secondary" onClick={() => { setSidebarOpen(false); setShowMemory(true); }}>
                  <Brain size={14} /> 记忆
                </OreButton>
                <OreButton color="secondary" onClick={() => { setSidebarOpen(false); setShowSkill(true); }} title="查看 AI 写作规范">
                  skill.md
                </OreButton>
                <OreButton color="secondary" onClick={() => { setSidebarOpen(false); setShowExtensions(true); }} title="管理扩展与钩子">
                  <Puzzle size={14} /> 扩展
                </OreButton>
                <OreButton color="secondary" onClick={() => { setSidebarOpen(false); setShowSettings(true); }}>
                  <SettingsIcon size={14} /> 设置
                </OreButton>
              </div>
              <ExtensionSlot slot="sidebar.tools" items={extUi} />
            </>
          )}
          {sidebarTab === 'artifacts' && !artifactsFullscreen && (
            <React.Suspense fallback={null}>
              <ArtifactsPanel conversationId={currentId}
                              fullscreen={false}
                              onToggleFullscreen={() => { setArtifactsFullscreen(true); setSidebarOpen(false); }}
                              onInsert={insertArtifact}
                              onSendToEditor={sendToEditor} onOpenFile={setFileViewer} toast={toast} />
            </React.Suspense>
          )}
          {sidebarTab === 'windows' && (
            <WindowPanel open={floatWins} closed={closedFloatWins} trash={trashWins}
                         minimizedIds={minimizedIds}
                         onFocus={restoreFloat} onMinimize={minimizeFloat} onClose={closeFloat}
                         onReopen={reopenFloat} onRestoreAll={restoreAllFloats}
                         onTrash={trashFloatWins} onRestore={restoreFloatWins} onPurge={purgeFloatWins} />
          )}
          {sidebarTab === 'files' && (
            <React.Suspense fallback={null}>
              <WorkspaceFiles onOpenFile={setFileViewer} />
            </React.Suspense>
          )}
          <OreDivider />
          <div className="sidebar-foot">
            <div>React + Showdown + oreui-web</div>
            <div>会话 <code>data/db.json</code> · 图形缓存 <code>cache/</code></div>
          </div>
        </aside>

        {sidebarTab === 'artifacts' && artifactsFullscreen && (
          <React.Suspense fallback={null}>
            <ArtifactsPanel conversationId={currentId}
                            fullscreen
                            onToggleFullscreen={() => { setArtifactsFullscreen(false); setSidebarOpen(false); }}
                            onInsert={insertArtifact}
                            onSendToEditor={sendToEditor} onOpenFile={setFileViewer} toast={toast} />
          </React.Suspense>
        )}

        <main className="chat">
          <div className="messages" ref={messagesRef} onScroll={onMessagesScroll}>
            <ErrorBoundary onRetry={() => { void syncLive(); }}>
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
              <>
                {hiddenMessageCount > 0 && (
                  <div className="msg-fold">
                    <button type="button" onClick={() => setShowAllMessages(true)}>
                      展开更早的 {hiddenMessageCount} 条消息
                    </button>
                  </div>
                )}
                {showAllMessages && messages.length > MESSAGE_FOLD_LIMIT && (
                  <div className="msg-fold">
                    <button type="button" onClick={() => setShowAllMessages(false)}>收起更早的消息</button>
                  </div>
                )}
                {visibleMessages.map((m, i) => {
                  const idx = i + messageOffset;
                  return (
                    <MessageRow key={m.id} message={m} model={settings.model}
                                streaming={Boolean(m.streaming)} toast={toast}
                                hasLaterUser={Boolean(m.ask && hasLaterUser[idx])}
                                onAskAnswer={onAskAnswer}
                                onUiCallback={onUiCallback} theme={theme}
                                collapseLines={settings.collapseLines}
                                isLast={idx === messages.length - 1}
                                onRegenerate={regenerateMessage}
                                onEditResend={editResendMessage}
                                onFix={fixWithAI}
                                onSendToEditor={sendToEditor} />
                  );
                })}
              </>
            )}
            {inlineJobs.length > 0 && (
              <div className="jobs-inline-list">
                {inlineJobs.slice(0, 6).map((j) => (
                  <JobInlineCard key={j.id} job={j} onOpen={openJob} onCancel={cancelJob} />
                ))}
              </div>
            )}
            </ErrorBoundary>
            <div ref={endRef} />
          </div>

          <div className="composer">
            <React.Suspense fallback={null}>
              {showPalette && (
                <CommandPalette
                  open
                  commands={paletteCommands}
                  onClose={() => {
                    setShowPalette(false);
                    requestAnimationFrame(() => document.querySelector('.composer-input')?.focus());
                  }}
                />
              )}
            </React.Suspense>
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
                      : <span className="attach-icon"><FileText size={14} /></span>}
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
              placeholder="输入消息…  Enter 发送，Shift+Enter 换行，/ 唤起命令"
              onChange={(e) => {
                const v = e.target.value;
                // 空输入框里输入 / 直接唤起命令面板，手机端少打字
                if (v === '/' && !draft) { setShowPalette(true); return; }
                setDraft(v);
              }}
              onKeyDown={(e) => {
                if (e.key !== 'Enter' || e.shiftKey) return;
                // 移动端软键盘回车只换行，不发送
                if (window.matchMedia?.('(pointer: coarse)').matches) return;
                e.preventDefault();
                send();
              }}
            />
            <div className="composer-bar">
              <div style={{ position: 'relative' }}>
                <button type="button" className="composer-plus"
                        onClick={() => setShowPlusMenu((v) => !v)}
                        disabled={uploading}
                        title="附件与输出选项" aria-label="附件与输出选项"
                        aria-expanded={showPlusMenu}>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor"
                       strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
                    <path d="M12 5v14M5 12h14" />
                  </svg>
                </button>
                {showPlusMenu && (
                  <>
                    <div className="plus-overlay" onClick={() => setShowPlusMenu(false)} />
                    <div className="plus-menu" role="menu">
                      <button type="button" className="plus-menu-item" role="menuitem"
                              disabled={streaming || uploading}
                              onClick={() => { setShowPlusMenu(false); fileRef.current?.click(); }}>
                        <span>{uploading ? '上传中…' : <><Paperclip size={15} /> 添加附件</>}</span>
                        <small>图片 / 文档 / LaTeX</small>
                      </button>
                      <div className="plus-menu-item">
                        <span>流式输出（SSE）</span>
                        <OreSwitch checked={Boolean(settings.stream)} onChange={onStreamToggle} disabled={streaming} />
                      </div>
                    </div>
                  </>
                )}
              </div>
              <select className="model-select" value={settings.model || ''}
                      onChange={onModelChange} disabled={streaming}
                      title="选择模型（列表来自当前供应商「获取模型」）">
                {!settings.model && <option value="">选择模型…</option>}
                {(() => {
                  const list = Array.isArray(settings.models) ? settings.models : [];
                  const cur = settings.model || '';
                  const opts = cur && !list.includes(cur) ? [cur, ...list] : list;
                  return opts.map((m) => <option key={m} value={m}>{m}</option>);
                })()}
              </select>
              <span className="composer-tip">公式与图形在回复结束后自动排版</span>
              {streaming ? (
                <OreButton color="secondary" onClick={stopStream}><Square size={12} fill="currentColor" stroke="none" /> 停止生成</OreButton>
              ) : (
                <OreButton variant="hero" onClick={() => send()} disabled={uploading} loading={false}>
                  <Send size={14} /> 发送
                </OreButton>
              )}
            </div>
          </div>

          <ExtensionSlot slot="chat.belowComposer" items={extUi} />

          {jobDetail && (
            <div className="job-detail-mask" onClick={() => setJobDetail(null)}>
              <div className="job-detail" onClick={(e) => e.stopPropagation()}>
                <div className="job-detail-head">
                  <span className="job-id">{jobDetail.id}</span>
                  <span className={`job-status job-${jobDetail.status}`}>{jobStatusLabel(jobDetail.status)}</span>
                  {jobDetail.exitCode != null && <span>退出码 {jobDetail.exitCode}</span>}
                  {jobDetail.ms != null && <span>{jobDetail.ms} ms</span>}
                  {jobDetail.status === 'running' && (
                    <button className="job-close" onClick={() => cancelJob(jobDetail.id)}>取消任务</button>
                  )}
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
            </div>
          )}
          {agentsList.length > 0 && !agentsBarHidden && (
            <AgentsBar agents={agentsList} open={agentsOpen}
                       onToggle={() => setAgentsOpen((v) => !v)}
                       onClose={() => setAgentsBarHidden(true)}
                       detailId={agentDetailId}
                       onSelect={(id) => setAgentDetailId((cur) => (cur === id ? null : id))} />
          )}
          <footer className="statusbar-slot">
            <ExtensionSlot slot="statusbar" items={extUi} />
          </footer>
        </main>
      </div>

      {floatWins.length > 0 && (
        <div className="float-layer">
          {floatWins.map((w) => (
            <FloatWindow key={w.id} widget={w} theme={theme} onClose={closeFloat}
                         geometry={floatGeom[w.id]}
                         onMoved={moveFloat} onMinimize={minimizeFloat}
                         minimized={minimizedIds.includes(w.id)} />
          ))}
        </div>
      )}
      <WindowDock windows={minimizedWins} onRestore={restoreFloat} onClose={closeFloat} />
      <React.Suspense fallback={null}>
        {showSettings && <SettingsDrawer open onClose={() => setShowSettings(false)}
                        onSaved={(s) => { setSettings((prev) => ({ ...prev, ...s })); loadHealth(); }}
                        toast={toast} onUpdate={startUpdate} />}
      </React.Suspense>
      <ExtensionsModal open={showExtensions} onClose={() => setShowExtensions(false)}
                       toast={toast} onChanged={loadExtUi} />
      {shellAsk && (
        <div className="shell-ask-mask">
          <div className="shell-ask">
            <div className="panel-kicker">{shellAsk.title || `SHELL · ${({ readonly: '仅读取', workspace: '工作区内修改', full: '完全控制' }[shellAsk.mode] || '命令确认')}`}</div>
            <h3>AI 请求执行命令</h3>
            <pre className="shell-ask-cmd">{shellAsk.command}</pre>
            <div className="shell-ask-actions">
              <OreButton color="secondary" onClick={() => onShellDecision(false)}>拒绝</OreButton>
              <OreButton variant="hero" onClick={() => onShellDecision(true)}>允许执行</OreButton>
            </div>
          </div>
        </div>
      )}
      <React.Suspense fallback={null}>
        {showSkill && <SkillModal open onClose={() => setShowSkill(false)} toast={toast} />}
        {showEditor && <LatexEditor open onClose={() => setShowEditor(false)} toast={toast}
                     split={editorSplit} initialSource={editorSource}
                     onToggleSplit={() => setEditorSplit((v) => !v)} />}
        {showMemory && <MemoryModal open onClose={() => setShowMemory(false)} toast={toast} />}
        {fileViewer && <FileViewer file={fileViewer} onClose={() => setFileViewer(null)} toast={toast} />}
      </React.Suspense>
      <div className={`toast ${toastText ? '' : 'hidden'}`}>{toastText}</div>
      {updateJob && <UpdateOverlay job={updateJob} />}
      {updateNotice && (
        <UpdateNotice
          info={updateNotice}
          onUpdate={() => { setUpdateNotice(null); void startUpdate(); }}
          onClose={() => setUpdateNotice(null)}
        />
      )}
      {!health && <div className="boot"><OreSpinner /> 正在连接服务…</div>}
    </div>
  );
}
