import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { getSettings, loadSkill, PATHS } from './config.js';
import * as memory from './memory.js';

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

/** 把 baseURL 归一成 OpenAI 兼容的 GET /models 完整地址（用于「获取模型」） */
export function modelsURL(baseURL) {
  const raw = String(baseURL || '').trim().replace(/\/+$/, '');
  if (!raw) throw new Error('未配置 Base URL');
  const q = raw.indexOf('?');
  let p = q >= 0 ? raw.slice(0, q) : raw;
  const query = q >= 0 ? raw.slice(q + 1) : '';
  if (!/\/models$/.test(p)) {
    if (/\/chat\/completions$/.test(p)) p = `${p.replace(/\/chat\/completions$/, '')}/models`;
    else if (/\/v\d+(\.\d+)?$/.test(p) || p.includes('/deployments/')) p = `${p}/models`;
    else p = `${p}/v1/models`;
  }
  return query ? `${p}?${query}` : p;
}

function attachmentPart(att) {
  const file = path.join(PATHS.uploads, path.basename(String(att.file || '')));
  let buf;
  try { buf = fs.readFileSync(file); } catch { return null; }
  const type = String(att.type || '');
  const name = String(att.name || att.file || 'file');
  if (type.startsWith('image/')) {
    return { type: 'image_url', image_url: { url: `data:${type};base64,${buf.toString('base64')}` } };
  }
  if (type.startsWith('text/') || /\.(txt|md|markdown|json|csv|log|tex)$/i.test(name)) {
    return { type: 'text', text: `[附件 ${name}]\n${buf.toString('utf8').slice(0, 30000)}` };
  }
  if (type === 'application/pdf' || /\.pdf$/i.test(name)) {
    try {
      const text = execFileSync('pdftotext', [file, '-'], { encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 });
      return { type: 'text', text: `[附件 ${name}]\n${text.slice(0, 30000)}` };
    } catch { /* 没有 pdftotext 时退化为文件说明 */ }
  }
  return { type: 'text', text: `[附件 ${name}（${type || '未知类型'}，${buf.length} 字节）已上传]` };
}

function messageContent(text, attachments) {
  const list = Array.isArray(attachments) ? attachments : [];
  if (!list.length) return text;
  const parts = [];
  if (text) parts.push({ type: 'text', text });
  for (const att of list) {
    const p = attachmentPart(att);
    if (p) parts.push(p);
  }
  return parts.length ? parts : text;
}

export function buildMessages(history, userText, extra, currentAttachments = [], uiContext = null) {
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
  if (String(settings.ENABLE_TOOLS) !== 'false') {
    parts.push(
      '你可以调用工具：\n' +
      '- ask_user：需要用户补充信息或确认时提问。这是阻塞式提问：用户回答后本轮会继续，把答案作为工具结果返回给你，不要重复提问；\n' +
      '- node_run：编写并运行 Node.js 代码；读写文件被 Node 权限模型限制在 workspace/ 目录内；background=true 可在后台运行并返回 job_id；\n' +
      '- fs_read / fs_write / fs_edit / fs_list：读取、写入、精确替换或应用 unified diff（文本或 workspace 内 diff_path 文件）、列出 workspace/ 内的文件（路径一律为 workspace/ 内的相对路径）；改已有文件优先用 fs_edit，避免整文件重写；\n' +
      '- web_search：联网搜索最新信息（新闻、版本、价格、事实核查），返回标题、链接、时间和摘要；结果需核对，必要时用 web_fetch 打开原文；\n' +
      '- web_fetch：抓取公网网页并提取正文（HTML/文本/JSON），用于读取搜索结果全文或文档；会自动拒绝内网地址；\n' +
      '- shell：按设置中的 Shell 权限模式执行命令（仅读取/工作区内修改/完全控制）；确认策略可按模式设为全部确认、仅危险命令确认或不拦截；模式不允许时会返回提示，不要反复重试；\n' +
      '- ext_list / ext_write / ext_manage：查看、编写、启停、删除、导入导出扩展（插件）。扩展可订阅观察性钩子（chat/tool/message 等）、声明 UI 注入槽位（topbar.actions / sidebar.tools / chat.belowComposer）；入口为 ESM 模块并导出 activate(ctx)；\n' +
      '- math_eval：基于 mathjs 计算数学表达式（支持变量、函数、隐式乘法、幂、取模、阶乘；可用分号或换行分隔多条语句和赋值，如 `t=1; sigma=1/(1+exp(-t))`），用于普通数值计算与精确核算；\n' +
      '- math_symbolic：基于 nerdamer 做符号运算（化简、展开、因式分解、解方程、求导、积分、定积分、极限、代入），默认自动渲染成 LaTeX 图；传 render:false 可只求解不画图；只有需要符号推导时才用，纯数值计算仍用 math_eval；\n' +
      '- math：执行 .math 脚本（Math DSL），支持数值变量/函数、符号命令、if/for/while 控制流，数值与符号可混用；可用 code 传脚本或 file 读取 workspace 内的 .math 文件；默认只求解不画图，render:true 渲染最后一个符号结果；\n' +
      '- latex_render：本地编译 LaTeX（公式、TikZ、表格或完整文档）并把结果图直接显示在对话里；\n' +
      '- math_plot：本地用 pgfplots 绘制一元函数图像并显示在对话里；\n' +
      '- save_svg：把已编译的 math_/svg_ 产物保存为 workspace/ 内的 .svg 文件，之后可用 render_ui 的 ore.svg(path) 内嵌；\n' +
      '- spawn_agent：非阻塞创建子 agent 在后台执行任务，立即返回 agent_id；子 agent 有独立的工具轮次上限，完成后结果会交回主 agent；\n' +
      '- agent_send / agent_inbox / agent_list：和主 agent 或其它子 agent 运行时通信，读取消息、列出子 agent 状态；\n' +
      '- render_ui：在聊天页面渲染可交互界面。template 可选 survey（问卷）/ todo（待办）/ custom（自定义 html+js）；' +
      'mode=blocking 会暂停本轮等待用户操作并拿到结果，mode=nonblocking 界面常驻、回调稍后送达；' +
      'placement=float 会创建页面级悬浮窗（可拖动、刷新后由服务端恢复）；' +
      '可用 file 从 workspace/ 加载 .html/.js/.json 界面文件；每次渲染都会返回 widget_id；' +
      '自定义 JS 支持 ore.cardBody、ore.katex（$...$ 也会自动渲染）、ore.svg(path) 内嵌 SVG，以及 ore.pageInfo() 读取会话信息；' +
      '页面钩子用 ore.onPage(event, fn) 订阅会话/生成/主题等变化，页面修改用 ore.pageAction(action, payload)；' +
      '界面脚本的数组字段先用 ore.array(x) 或 Array.isArray 兜底，脚本出错会自动回传给你修复；\n' +
      '- list_ui / close_ui：列出本会话所有交互组件（含悬浮窗）的 id、状态与最近回调；修改或再次展示已有组件时，先 list_ui 拿到 id，再用 render_ui 传 widget_id；close_ui 关闭组件或悬浮窗；\n' +
      '- list_artifacts / inspect_artifact / reuse_artifact：列出当前对话所有带 id 的产物（后台任务、LaTeX、SVG、界面、提问），按 id 查看详情或再次调用；node_run 设 background=true 会返回 job_id，用 inspect_artifact 看进度；\n' +
      '- remember / recall：写入或检索长期记忆。remember 必须提供 title（简短标题）和 content；系统只自动提供记忆标题，需要正文时调用 recall。\n' +
      '需要用户填写表单、点选或在页面里操作时，优先使用 render_ui，而不是让用户用文字回答。\n' +
      'workspace/skill/ 下预置了详细资料：skill/README.md 是总导览，skill/LaTeX/ 有语法、公式、TikZ、宏包与排错文档，skill/tools/ 下每个工具各有一份说明。不确定参数或需要复杂 LaTeX 写法时，用 fs_list / fs_read 按需查阅，不要整篇加载。',
    );
  }
  if (uiContext) {
    const lines = [];
    const widgets = Array.isArray(uiContext.widgets) ? uiContext.widgets : [];
    const callbacks = Array.isArray(uiContext.callbacks) ? uiContext.callbacks : [];
    if (widgets.length) {
      lines.push('本会话已有交互组件（需要修改时用 render_ui 并传对应的 widget_id）：');
      for (const w of widgets) {
        lines.push(`- id=${w.id} 标题「${w.title}」模板=${w.template} 模式=${w.mode} 状态=${w.status}`);
      }
    }
    if (callbacks.length) {
      const errors = callbacks.filter((cb) => cb.action === '__script_error');
      const normal = callbacks.filter((cb) => cb.action !== '__script_error');
      if (errors.length) {
        lines.push('以下界面脚本渲染失败，必须修复（先用 widget_id 调 render_ui，传同样的 widget_id；数组字段用 Array.isArray(x) ? x : [] 兜底）：');
        for (const cb of errors) {
          const p = cb.payload || {};
          lines.push(`- 组件「${cb.title}」(${cb.widgetId}) 错误：${p.message || ''}\n  ${String(p.stack || '').slice(0, 1200)}`);
        }
      }
      if (normal.length) {
        lines.push('以下是从界面收到的用户回调（在合适时据此继续处理，不要重复渲染同一界面）：');
        for (const cb of normal) {
          lines.push(`- 组件「${cb.title}」(${cb.widgetId}) action=${cb.action} payload=${JSON.stringify(cb.payload)}`);
        }
      }
    }
    if (lines.length) parts.push(lines.join('\n'));
  }
  if (!history.length) {
    // 新对话只注入记忆标题，避免一次性塞入全部正文；需要正文时由模型调用 recall
    const mems = memory.listMemories();
    if (mems.length) {
      const titles = mems.slice(0, 80).map((m, i) => `${i + 1}. ${m.title}`);
      parts.push(
        `当前记忆区（共 ${mems.length} 条，这里只列出标题；需要查看完整内容时调用 recall 工具）：\n` +
        titles.join('\n') +
        (mems.length > 80 ? `\n…还有 ${mems.length - 80} 条` : ''),
      );
    }
  }
  if (extra) parts.push(`\n附加要求：\n${extra}`);
  if (parts.length) messages.push({ role: 'system', content: parts.join('\n\n') });

  for (const m of history) {
    if (!m || !['user', 'assistant'].includes(m.role)) continue;
    messages.push({ role: m.role, content: messageContent(String(m.content || ''), m.attachments) });
    // 阻塞式提问的回答保存在消息 meta 里，补进上下文，避免后续轮次丢失
    if (m.role === 'assistant' && m.ask?.answered && m.ask.answer) {
      messages.push({ role: 'user', content: `（对提问「${m.ask.question}」的回答）${m.ask.answer}` });
    }
  }
  messages.push({ role: 'user', content: messageContent(userText, currentAttachments) });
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
export async function chat({ messages, onDelta, onReasoning, onToolCalls, onToolDelta, tools, signal, overrides = {} }) {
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
  if (Array.isArray(tools) && tools.length) {
    payload.tools = tools;
    payload.tool_choice = 'auto';
  }

  // 空闲超时：上游持续有数据就不中断，只有长时间没有任何新数据才终止。
  // 固定的总超时会在长回答 / 思考模型正常生成时被误杀。
  const idleMs = Math.max(30000, Number(s.AI_IDLE_TIMEOUT_MS) || 180000);
  const controller = new AbortController();
  let idleTimer = null;
  const touch = () => {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      controller.abort(new Error(`AI 响应超时：超过 ${Math.round(idleMs / 1000)} 秒没有收到新数据`));
    }, idleMs);
  };
  const onExternalAbort = () => controller.abort(signal?.reason);
  if (signal) {
    if (signal.aborted) onExternalAbort();
    else signal.addEventListener('abort', onExternalAbort, { once: true });
  }
  touch();

  try {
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
      signal: controller.signal,
    });
    if (!resp.ok) throw new Error(await readError(resp));

    if (!stream) {
      const data = await resp.json();
      const msg = data?.choices?.[0]?.message;
      if (msg?.tool_calls?.length && typeof onToolCalls === 'function') onToolCalls(msg.tool_calls);
      const text = msg?.content;
      if (typeof text !== 'string') {
        if (msg?.tool_calls?.length) return '';
        throw new Error('上游响应缺少 choices[0].message.content');
      }
      return text;
    }

    // 有的网关忽略 stream:true 直接返回 JSON；退化为一次性内容，至少不丢答案
    const contentType = resp.headers.get('content-type') || '';
    if (/application\/json/i.test(contentType)) {
      const text = await resp.text();
      let data;
      try { data = JSON.parse(text); } catch { /* ignore */ }
      const msg = data?.choices?.[0]?.message;
      if (msg?.tool_calls?.length && typeof onToolCalls === 'function') onToolCalls(msg.tool_calls);
      const content = msg?.content;
      if (typeof content === 'string') {
        if (content) onDelta(content);
        return content;
      }
      if (msg?.tool_calls?.length) return '';
      throw new Error(`上游返回 JSON 而不是 SSE：${text.slice(0, 300)}`);
    }

    if (!resp.body) throw new Error('上游未返回流式响应体');
    const reader = resp.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let full = '';
    const toolCalls = [];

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
        const tc = j?.choices?.[0]?.delta?.tool_calls;
        if (Array.isArray(tc)) {
          let touched = false;
          for (const part of tc) {
            const idx = Number.isInteger(part?.index) ? part.index : toolCalls.length;
            if (!toolCalls[idx]) toolCalls[idx] = { id: '', type: 'function', function: { name: '', arguments: '' } };
            const cur = toolCalls[idx];
            if (part?.id) cur.id = part.id;
            if (part?.function?.name) cur.function.name += part.function.name;
            if (part?.function?.arguments) cur.function.arguments += part.function.arguments;
            touched = true;
          }
          // 流式下发工具调用：不必等整轮结束，前端可边生成参数边显示工具卡片
          if (touched && typeof onToolDelta === 'function') {
            onToolDelta(toolCalls.map((c, i) => (c ? {
              index: i,
              id: c.id,
              name: c.function.name,
              arguments: c.function.arguments,
            } : null)).filter(Boolean));
          }
        }
      }
    };

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      touch();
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
    const calls = toolCalls.filter(Boolean);
    if (calls.length && typeof onToolCalls === 'function') onToolCalls(calls);
    return full;
  } catch (e) {
    if (controller.signal.aborted && !signal?.aborted) {
      const reason = controller.signal.reason;
      throw reason instanceof Error ? reason : new Error('AI 响应超时，请重试');
    }
    throw e;
  } finally {
    clearTimeout(idleTimer);
    signal?.removeEventListener?.('abort', onExternalAbort);
  }
}
