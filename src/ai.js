import { getSettings, loadSkill } from './config.js';

/** 把 baseURL 归一成 /chat/completions 完整地址 */
export function completionURL(baseURL) {
  const raw = String(baseURL || '').trim().replace(/\/+$/, '');
  if (!raw) throw new Error('未配置 OPENAI_BASE_URL');
  const q = raw.indexOf('?');
  let p = q >= 0 ? raw.slice(0, q) : raw;
  const query = q >= 0 ? raw.slice(q + 1) : '';
  if (!/\/chat\/completions$/.test(p)) {
    // Azure OpenAI / 已带版本号的网关 / 普通域名
    if (/\/v\d+(\.\d+)?$/.test(p) || p.includes('/deployments/')) {
      p = `${p}/chat/completions`;
    } else {
      // 常见兼容网关（DeepSeek/Qwen/Moonshot/Ollama/vLLM/one-api）通常挂在 /v1
      p = `${p}/v1/chat/completions`;
    }
  }
  return query ? `${p}?${query}` : p;
}

export function buildMessages(history, userText, extra) {
  const settings = getSettings();
  const messages = [];
  const parts = [];
  if (String(settings.INJECT_SKILL) !== 'false') {
    const skill = loadSkill();
    if (skill) {
      parts.push(
        '你正在使用 AI LaTeX Studio。下面是本产品的输出契约与写作规范，必须严格遵守，否则用户端无法正确渲染。',
        skill,
      );
    }
  }
  if (extra) parts.push(`\n附加要求：\n${extra}`);
  if (parts.length) messages.push({ role: 'system', content: parts.join('\n\n') });

  for (const m of history) {
    if (!m || !['user', 'assistant'].includes(m.role)) continue;
    messages.push({ role: m.role, content: String(m.content || '') });
  }
  messages.push({ role: 'user', content: userText });
  return messages;
}

async function readError(resp) {
  let text = '';
  try { text = await resp.text(); } catch { /* ignore */ }
  let detail = text.slice(0, 600);
  try {
    const j = JSON.parse(text);
    detail = j?.error?.message || j?.message || detail;
  } catch { /* ignore */ }
  return `上游返回 ${resp.status}：${detail}`;
}

/**
 * 调用 OpenAI 格式 /chat/completions。
 * onDelta 存在时走 SSE 流式，返回拼接后的完整文本；否则返回普通 JSON 响应文本。
 */
export async function chat({ messages, onDelta, onReasoning, signal, overrides = {} }) {
  const s = { ...getSettings(), ...overrides };
  if (!s.OPENAI_API_KEY || s.OPENAI_API_KEY === 'sk-your-key-here') {
    throw new Error('尚未配置 API Key，请在右上角「设置」中填写，或编辑 .env 的 OPENAI_API_KEY');
  }
  const url = completionURL(s.OPENAI_BASE_URL);
  const stream = typeof onDelta === 'function';
  const payload = {
    model: s.OPENAI_MODEL,
    messages,
    temperature: Number.isFinite(Number(s.OPENAI_TEMPERATURE)) ? Number(s.OPENAI_TEMPERATURE) : 0.3,
    stream,
  };

  const resp = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${s.OPENAI_API_KEY}`,
      Accept: stream ? 'text/event-stream' : 'application/json',
      // 避免上游/代理对 SSE 做 gzip 缓冲
      'Accept-Encoding': 'identity',
    },
    body: JSON.stringify(payload),
    signal: signal ?? AbortSignal.timeout(180000),
  });
  if (!resp.ok) throw new Error(await readError(resp));

  if (!stream) {
    const data = await resp.json();
    const text = data?.choices?.[0]?.message?.content;
    if (typeof text !== 'string') throw new Error('上游响应缺少 choices[0].message.content');
    return text;
  }

  // 有的网关忽略 stream:true 直接返回 JSON；退化为一次性内容，至少不丢答案
  const contentType = resp.headers.get('content-type') || '';
  if (/application\/json/i.test(contentType)) {
    const text = await resp.text();
    let data;
    try { data = JSON.parse(text); } catch { /* ignore */ }
    const content = data?.choices?.[0]?.message?.content;
    if (typeof content === 'string') {
      onDelta(content);
      return content;
    }
    throw new Error(`上游返回 JSON 而不是 SSE：${text.slice(0, 300)}`);
  }

  if (!resp.body) throw new Error('上游未返回流式响应体');
  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let full = '';

  const handleEvent = (raw) => {
    const lines = raw.split(/\r?\n/);
    for (const line of lines) {
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (!data || data === '[DONE]') continue;
      let j;
      try { j = JSON.parse(data); } catch { continue; }
      // 思考型模型（如 spark-x2.5）会先输出 reasoning_content；透传给前端显示
      const reasoning = j?.choices?.[0]?.delta?.reasoning_content;
      if (typeof reasoning === 'string' && reasoning && typeof onReasoning === 'function') {
        onReasoning(reasoning);
      }
      // 兼容 content 为字符串或数组（多模态响应）
      let delta = j?.choices?.[0]?.delta?.content;
      if (Array.isArray(delta)) delta = delta.map((d) => d?.text ?? '').join('');
      if (typeof delta === 'string' && delta) {
        full += delta;
        onDelta(delta);
      }
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    // SSE 事件分隔符可能是 \n\n、\r\n\r\n 或 \r\r；
    // 只按 \n\n 切会把整个响应憋到结束才一次性显示。
    let m;
    while ((m = /\r\n\r\n|\n\n|\r\r/.exec(buffer)) !== null) {
      const chunk = buffer.slice(0, m.index);
      buffer = buffer.slice(m.index + m[0].length);
      handleEvent(chunk);
    }
  }
  buffer += decoder.decode();
  if (buffer.trim()) handleEvent(buffer.replace(/\r/g, ''));
  return full;
}
