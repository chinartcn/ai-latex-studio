import * as store from './store.js';
import { getSettings } from './config.js';
import { emitHook, runTransformHook } from './extensions.js';

/** 保留最近 N 轮的工具调用明细 */
export const DEFAULT_KEEP_ROUNDS = 10;
/** 每 N 轮触发一次压缩 */
export const DEFAULT_INTERVAL = 15;

const clone = (value) => {
  try {
    return structuredClone(value);
  } catch {
    return JSON.parse(JSON.stringify(value));
  }
};

/**
 * 自动压缩工具调用历史：每隔 interval 轮触发一次，
 * 把最近 keepRounds 轮之外的 message.tools 明细删除，只留下压缩计数。
 * 扩展可通过 `history:compact` 钩子改写 keepRounds / interval / messages。
 */
export async function maybeCompactToolHistory(conversationId) {
  return compactToolHistory(conversationId, { force: false });
}

/**
 * 压缩入口。force=true 为手动触发：忽略开关与轮次间隔，立即按 keepRounds 清理。
 */
export async function compactToolHistory(conversationId, { force = false } = {}) {
  if (!force && getSettings().TOOL_HISTORY_COMPACT === false) return null;
  const convo = store.getConversation(conversationId);
  if (!convo) return null;

  const rounds = convo.messages.filter((m) => m.role === 'assistant').length;
  if (!force && (rounds < DEFAULT_INTERVAL || rounds % DEFAULT_INTERVAL !== 0)) return null;

  const payload = await runTransformHook('history:compact', {
    conversationId,
    round: rounds,
    keepRounds: DEFAULT_KEEP_ROUNDS,
    interval: DEFAULT_INTERVAL,
    messages: clone(convo.messages),
  });

  const keepRounds = Math.max(0, Math.min(500, Number(payload.keepRounds) || 0));
  const messages = Array.isArray(payload.messages) ? payload.messages : clone(convo.messages);
  const assistantIndexes = [];
  messages.forEach((m, i) => { if (m.role === 'assistant') assistantIndexes.push(i); });

  // 最近 keepRounds 轮的第一条 assistant 消息之前的内容都压缩
  const boundary = assistantIndexes.length - keepRounds;
  const cutoff = boundary > 0 ? assistantIndexes[boundary] : Infinity;

  let removed = 0;
  let affected = 0;
  if (!payload.customized) {
    messages.forEach((m, i) => {
      if (i >= cutoff) return;
      if (!Array.isArray(m.tools) || !m.tools.length) return;
      removed += m.tools.length;
      affected += 1;
      m.toolsCompacted = { count: m.tools.length, at: new Date().toISOString() };
      delete m.tools;
    });
  }

  if (removed || payload.customized) {
    store.updateMessages(conversationId, () => messages);
  }
  if (removed || payload.customized) {
    void emitHook('history:compacted', {
      conversationId, round: rounds, keepRounds, removed, affected,
      customized: Boolean(payload.customized),
    });
  }
  return {
    round: rounds, keepRounds, removed, affected,
    customized: Boolean(payload.customized), forced: force,
  };
}
