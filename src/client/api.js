export async function api(url, options = {}) {
  const r = await fetch(url, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
  });
  if (!r.ok) {
    let msg = `HTTP ${r.status}`;
    try { msg = (await r.json()).error || msg; } catch { /* ignore */ }
    throw new Error(msg);
  }
  return r.json();
}

export const getHealth = (refresh = false) => api(`/api/health${refresh ? '?refresh=1' : ''}`);
export const getSettings = () => api('/api/settings');
export const putSettings = (patch) => api('/api/settings', { method: 'PUT', body: JSON.stringify(patch) });
export const testMcpServer = (payload) => api('/api/mcp/test', { method: 'POST', body: JSON.stringify(payload) });
export const fetchModels = (payload) => api('/api/ai/models', { method: 'POST', body: JSON.stringify(payload) });
export const getSkill = async () => (await fetch('/api/skill')).text();
export const listConversations = () => api('/api/conversations');
export const createConversation = () => api('/api/conversations', { method: 'POST', body: '{}' });
export const getConversation = (id) => api(`/api/conversations/${id}`);
export const getLive = (id) => api(`/api/conversations/${id}/live`);
export const listAgents = (id) => api(`/api/conversations/${id}/agents`);
export const listWindows = (id) => api(`/api/conversations/${id}/windows`);
export const listAllWindows = (id) => api(`/api/conversations/${id}/windows?all=1`);
export const listTrash = (id) => api(`/api/conversations/${id}/trash`);
export const trashWidgets = (ids) => api('/api/widgets/trash', { method: 'POST', body: JSON.stringify({ ids }) });
export const restoreWidgets = (ids) => api('/api/widgets/trash/restore', { method: 'POST', body: JSON.stringify({ ids }) });
export const purgeWidgets = (ids) => api('/api/widgets/trash/purge', { method: 'POST', body: JSON.stringify({ ids }) });
export const listArtifacts = (id) => api(`/api/conversations/${id}/artifacts`);
export const closeWidget = (id) => api(`/api/widgets/${id}/close`, { method: 'POST', body: '{}' });
export const createFloatWindow = (payload) =>
  api('/api/widgets', { method: 'POST', body: JSON.stringify(payload) });
export const openWidgetWindow = (id) =>
  api(`/api/widgets/${encodeURIComponent(id)}/open`, { method: 'POST', body: '{}' });
export const updateWidget = (id, patch) =>
  api(`/api/widgets/${encodeURIComponent(id)}/update`, { method: 'POST', body: JSON.stringify(patch) });
export const emitExtensionEvent = (extId, payload) =>
  api(`/api/extensions/${encodeURIComponent(extId)}/event`, { method: 'POST', body: JSON.stringify(payload) });
export const saveFloat = (id, float) =>
  api(`/api/widgets/${id}/float`, { method: 'POST', body: JSON.stringify({ float }) });
export const patchConversation = (id, title) => api(`/api/conversations/${id}`, { method: 'PATCH', body: JSON.stringify({ title }) });
export const compactHistory = (id) => api(`/api/conversations/${id}/compact`, { method: 'POST', body: '{}' });
export const deleteConversation = (id) => api(`/api/conversations/${id}`, { method: 'DELETE' });
export const renderMessage = (content, force = false, extra = {}) =>
  api('/api/render-message', { method: 'POST', body: JSON.stringify({ content, force, ...extra }) });
export const parseMessage = (content) =>
  api('/api/render-message', { method: 'POST', body: JSON.stringify({ content, deferLatex: true }) });
export const renderSource = (source, force = false) =>
  api('/api/render', { method: 'POST', body: JSON.stringify({ source, force }) });
export const uploadFile = (payload) =>
  api('/api/upload', { method: 'POST', body: JSON.stringify(payload) });
export const listWorkspace = (path = '.') =>
  api(`/api/workspace/list?path=${encodeURIComponent(path)}`);
export const runWorkspaceFile = (path, force = false) =>
  api('/api/workspace/run', { method: 'POST', body: JSON.stringify({ path, force }) });
export const listMemories = () => api('/api/memories');
export const addMemory = (title, content, tags) =>
  api('/api/memories', { method: 'POST', body: JSON.stringify({ title, content, tags }) });
export const deleteMemory = (id) => api(`/api/memories/${id}`, { method: 'DELETE' });
export const postUiCallback = (widgetId, action, payload) =>
  api('/api/ui/callback', { method: 'POST', body: JSON.stringify({ widgetId, action, payload }) });
export const answerAsk = (askId, answer) =>
  api(`/api/ask/${encodeURIComponent(askId)}/answer`, { method: 'POST', body: JSON.stringify({ answer }) });
export const decideShell = (shellId, approved) =>
  api(`/api/shell/${encodeURIComponent(shellId)}/decision`, { method: 'POST', body: JSON.stringify({ approved }) });
export const getWidget = (id) => api(`/api/widgets/${id}`);
export const listExtensions = () => api('/api/extensions');
export const listPublicExtensions = () => api('/api/extensions/public');
export const putExtension = (id, enabled) =>
  api(`/api/extensions/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ enabled }) });
export const deleteExtension = (id) =>
  api(`/api/extensions/${encodeURIComponent(id)}`, { method: 'DELETE' });
export const installExtension = (data) =>
  api('/api/extensions/install', { method: 'POST', body: JSON.stringify({ data }) });
export const listJobs = (conversationId) =>
  api(`/api/jobs?conversationId=${encodeURIComponent(conversationId || '')}`);
export const getJob = (id) => api(`/api/jobs/${encodeURIComponent(id)}`);
export const killJob = (id) => api(`/api/jobs/${encodeURIComponent(id)}/kill`, { method: 'POST', body: '{}' });
export const regenerate = (id) => api(`/api/conversations/${id}/regenerate`, { method: 'POST', body: '{}' });
export const getAbout = () => api('/api/about');
export const checkUpdate = () => api('/api/update/check');
export const getUpdateStatus = () => api('/api/update/status', { cache: 'no-store' });
export const getStartupUpdateCheck = () => api('/api/update/startup-check', { cache: 'no-store' });
export const applyUpdate = () => api('/api/update/apply', { method: 'POST', body: '{}' });

async function readSSE(resp, onEvent) {
  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  const handle = (raw) => {
    for (const line of raw.split(/\r?\n/)) {
      if (!line.startsWith('data:')) continue;
      let ev;
      try { ev = JSON.parse(line.slice(5).trim()); } catch { continue; }
      onEvent(ev);
    }
  };
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let m;
    while ((m = /\r\n\r\n|\n\n|\r\r/.exec(buf)) !== null) {
      handle(buf.slice(0, m.index));
      buf = buf.slice(m.index + m[0].length);
    }
  }
  if (buf.trim()) handle(buf);
}

/** SSE 流式对话：onEvent({type:'start'|'delta'|'done'|'error', ...}) */
export async function streamChat(id, content, stream, onEvent, signal, attachments = [], replaceMessageId = '') {
  const resp = await fetch(`/api/conversations/${id}/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ content, stream, attachments, ...(replaceMessageId ? { replaceMessageId } : {}) }),
    signal,
  });
  if (!resp.ok) {
    let msg = `HTTP ${resp.status}`;
    try { msg = (await resp.json()).error || msg; } catch { /* ignore */ }
    throw new Error(msg);
  }
  if (!stream) {
    const data = await resp.json();
    onEvent({ type: 'done', message: data.message });
    return;
  }
  await readSSE(resp, onEvent);
}

/** 刷新后重新接上正在生成的对话：先收到 resume 快照，再收到后续事件 */
export async function resumeChat(id, onEvent, signal) {
  const resp = await fetch(`/api/conversations/${id}/stream`, { signal });
  if (!resp.ok) {
    let msg = `HTTP ${resp.status}`;
    try { msg = (await resp.json()).error || msg; } catch { /* ignore */ }
    throw new Error(msg);
  }
  await readSSE(resp, onEvent);
}

/** 请求服务端停止当前生成 */
export const stopChat = (id) => api(`/api/conversations/${id}/stop`, { method: 'POST', body: '{}' });
