/* 子 agent：非阻塞运行、主 agent 与子 agent / 子 agent 之间的运行时消息。 */

import crypto from 'node:crypto';
import { chat } from './ai.js';
import { getSettings, loadSkill } from './config.js';

const agents = new Map();
const mainInbox = new Map(); // conversationId -> [{ from, fromName, text, at }]
const waiters = new Map(); // `${conversationId}::${owner}` -> Set(resolve)

const uid = () => crypto.randomBytes(6).toString('hex');
const nowIso = () => new Date().toISOString();

function inboxKey(conversationId, owner) {
  return `${conversationId || ''}::${owner || 'main'}`;
}

function wake(conversationId, owner) {
  const set = waiters.get(inboxKey(conversationId, owner));
  if (!set) return;
  waiters.delete(inboxKey(conversationId, owner));
  for (const resolve of set) resolve();
}

function queueFor(conversationId, owner) {
  if (!owner || owner === 'main') {
    if (!mainInbox.has(conversationId)) mainInbox.set(conversationId, []);
    return mainInbox.get(conversationId);
  }
  const agent = agents.get(owner);
  if (!agent || agent.conversationId !== conversationId) return null;
  return agent.inbox;
}

export function takeMessages(conversationId, owner = 'main') {
  const queue = queueFor(conversationId, owner);
  if (!queue || !queue.length) return [];
  return queue.splice(0, queue.length);
}

export function waitForMessages(conversationId, owner = 'main', timeoutMs = 30000) {
  const existing = takeMessages(conversationId, owner);
  if (existing.length) return Promise.resolve(existing);
  const key = inboxKey(conversationId, owner);
  return new Promise((resolve) => {
    if (!waiters.has(key)) waiters.set(key, new Set());
    const set = waiters.get(key);
    let timer = null;
    const done = () => {
      clearTimeout(timer);
      set.delete(done);
      resolve(takeMessages(conversationId, owner));
    };
    set.add(done);
    timer = setTimeout(done, Math.max(0, Math.min(300000, Number(timeoutMs) || 30000)));
  });
}

export function formatMessages(list) {
  if (!Array.isArray(list) || !list.length) return '';
  return [
    '以下是从其它 agent 收到的消息（在需要时据此调整或回复，不要原样复述）：',
    ...list.map((m) => `- [来自 ${m.fromName || m.from || 'main'} (${m.from || 'main'})] ${m.text}`),
  ].join('\n');
}

function resolveTarget(conversationId, to) {
  const raw = String(to || '').trim();
  if (!raw) return null;
  if (['main', 'parent', '主agent', '主 agent', 'user', '用户'].includes(raw.toLowerCase())) return 'main';
  if (agents.has(raw) && agents.get(raw).conversationId === conversationId) return raw;
  for (const a of agents.values()) {
    if (a.conversationId === conversationId && a.name === raw) return a.id;
  }
  return null;
}

/** 发送一条运行时消息；to 可以是 main、agent_id 或 agent 名称 */
export function sendMessage({ conversationId, from = 'main', to, text }) {
  const target = resolveTarget(conversationId, to);
  if (!target) return { ok: false, error: `找不到目标 agent：${to}` };
  const msg = {
    from,
    fromName: from === 'main' ? 'main' : (agents.get(from)?.name || from),
    text: String(text || '').slice(0, 20000),
    at: nowIso(),
  };
  const queue = queueFor(conversationId, target);
  if (!queue) return { ok: false, error: `目标 agent 不可用：${to}` };
  queue.push(msg);
  wake(conversationId, target);
  return { ok: true, target, targetName: target === 'main' ? 'main' : agents.get(target)?.name || target };
}

export function listAgents(conversationId) {
  return [...agents.values()]
    .filter((a) => a.conversationId === conversationId)
    .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))
    .map((a) => ({
      id: a.id,
      name: a.name,
      task: a.task,
      status: a.status,
      rounds: a.rounds,
      result: a.result,
      output: a.output.slice(-4000),
      inbox: (a.inbox || []).slice(-20).map((m) => ({ from: m.from, fromName: m.fromName, text: m.text, at: m.at })),
      maxRounds: a.maxRounds,
      createdAt: a.createdAt,
      updatedAt: a.updatedAt,
    }));
}

export function stopConversation(conversationId) {
  for (const a of agents.values()) {
    if (a.conversationId !== conversationId) continue;
    if (a.status !== 'running') continue;
    try { a.controller.abort(new Error('主 agent 已停止')); } catch { /* ignore */ }
    a.status = 'stopped';
    a.updatedAt = nowIso();
  }
}

function buildSystemPrompt(agent) {
  const s = getSettings();
  const parts = [
    '你是一个子 agent，只负责完成分配给你的任务，不要主动扩展到无关内容。',
    '你可以调用工具读写 workspace、运行代码、做数学/LaTeX、绘图等；完成后给出简洁、可直接使用的最终结果。',
    '需要最新信息或核对事实时可用 web_search 联网搜索，再用 web_fetch 读取原文。',
    '你可以和其它 agent 实时通信：',
    '- agent_send({to:"main", message:"..."}) 给主 agent 发消息；',
    '- agent_send({to:"agent_xxx", message:"..."}) 给其它子 agent 发消息；',
    '- agent_inbox({wait_ms: 30000}) 查看并清空发给你的消息，wait_ms > 0 时会等待；',
    '- agent_list() 查看本会话所有子 agent 的 id、名称和状态。',
    '不要使用 ask_user 或 render_ui；遇到不确定的信息先自己查资料或向 main 询问。',
  ];
  if (String(s.INJECT_SKILL) !== 'false') {
    const skill = loadSkill();
    if (skill) parts.push(`以下是本产品的输出契约与写作规范，必须遵守：\n${skill}`);
  }
  parts.push(`你的 agent id：${agent.id}\n你的名称：${agent.name}`);
  return parts.join('\n\n');
}

function buildAgentTools(allTools) {
  // 子 agent 不弹窗、不阻塞，因此不提供 shell；需要执行命令时交给主 agent
  const blocked = new Set(['spawn_agent', 'ask_user', 'render_ui', 'list_ui', 'shell', 'ext_write', 'ext_manage']);
  return (Array.isArray(allTools) ? allTools : []).filter((t) => !blocked.has(t?.function?.name));
}

async function runAgent(agent, allTools, runTool) {
  const s = getSettings();
  const tools = buildAgentTools(allTools);
  const messages = [
    { role: 'system', content: buildSystemPrompt(agent) },
    { role: 'user', content: agent.task },
  ];
  let lastText = '';
  let hitLimit = false;
  try {
    for (let round = 0; round < agent.maxRounds; round += 1) {
      if (agent.controller.signal.aborted) break;
      const incoming = takeMessages(agent.conversationId, agent.id);
      if (incoming.length) {
        messages.push({ role: 'user', content: formatMessages(incoming) });
      }
      agent.rounds = round + 1;

      let calls = [];
      let turn = '';
      let roundText = '';
      const ctx = {
        conversationId: agent.conversationId,
        agentId: agent.id,
        send: () => {},
        uiWidgets: [],
        mathItems: [],
        waitForUi: async () => ({ timeout: true }),
      };
      turn = await chat({
        messages,
        tools: tools.length ? tools : undefined,
        signal: agent.controller.signal,
        onDelta: (d) => { roundText += d; agent.output += d; },
        onToolCalls: (tc) => { calls = tc; },
      });
      if (turn) roundText = turn;
      if (roundText) lastText = roundText;
      if (!calls.length) break;

      calls = calls.map((c, i) => ({ ...c, id: c.id || `agent_${agent.id}_${round}_${i}` }));
      const toolMessages = [];
      for (const call of calls) {
        const name = call.function?.name || '';
        let args = {};
        try { args = JSON.parse(call.function?.arguments || '{}'); } catch { /* ignore */ }
        agent.updatedAt = nowIso();
        let content;
        try {
          content = await runTool(name, args, ctx);
        } catch (e) {
          content = `工具 ${name} 执行失败：${e?.message || e}`;
        }
        toolMessages.push({ role: 'tool', tool_call_id: call.id, content: String(content ?? '') });
      }
      messages.push(
        { role: 'assistant', content: turn || null, tool_calls: calls },
        ...toolMessages,
      );
      // 到了最后一轮仍有工具调用：标记为「达到上限」，不要静默结束
      if (round + 1 >= agent.maxRounds) hitLimit = true;
    }

    if (agent.controller.signal.aborted) {
      agent.status = 'stopped';
      agent.result = '已停止';
    } else {
      agent.status = 'done';
      agent.result = lastText || agent.output || '任务已完成。';
      if (hitLimit) {
        agent.result += `\n\n[已达到工具调用轮次上限 ${agent.maxRounds} 轮，任务可能未完成。'
          + '如需继续，请主 agent 询问用户后再发消息让该子 agent 续做或重新 spawn_agent。]`;
      }
    }
  } catch (e) {
    agent.status = agent.controller.signal.aborted ? 'stopped' : 'error';
    agent.result = agent.controller.signal.aborted ? '已停止' : `执行失败：${e?.message || e}`;
  } finally {
    agent.updatedAt = nowIso();
    // 结果交回主 agent，等待它下一次读取或下一轮对话
    const text = agent.status === 'error'
      ? `[子agent ${agent.name} 失败] ${agent.result}`
      : `[子agent ${agent.name} ${agent.status === 'stopped' ? '已停止' : '完成'}] ${agent.result}`;
    sendMessage({ conversationId: agent.conversationId, from: agent.id, to: 'main', text });
    agent.running = null;
  }
}

/** 非阻塞创建子 agent；立即返回 agent 对象 */
export function spawnAgent({ conversationId, task, name, allTools, runTool, maxRounds }) {
  const running = [...agents.values()].filter(
    (a) => a.conversationId === conversationId && a.status === 'running',
  ).length;
  if (running >= 8) return { error: '同时运行的子 agent 已达上限（8 个），请等待现有任务完成' };
  const s = getSettings();
  const id = `agent_${uid()}`;
  const agent = {
    id,
    conversationId: conversationId || '',
    name: String(name || `agent-${id.slice(-4)}`).slice(0, 40),
    task: String(task || '').slice(0, 20000),
    status: 'running',
    rounds: 0,
    output: '',
    result: '',
    inbox: [],
    createdAt: nowIso(),
    updatedAt: nowIso(),
    controller: new AbortController(),
    maxRounds: Math.max(1, Math.min(400, Number(maxRounds) || Number(s.SUBAGENT_MAX_ROUNDS) || 80)),
  };
  agents.set(id, agent);
  agent.running = runAgent(agent, allTools, runTool);
  return { agent };
}
