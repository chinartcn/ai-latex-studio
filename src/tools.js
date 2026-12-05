import * as memory from './memory.js';
import * as workspace from './workspace.js';
import * as widgets from './widgets.js';

export const TOOL_DEFS = [
  {
    type: 'function',
    function: {
      name: 'ask_user',
      description: '当你需要用户补充信息、确认选项或做决定时，调用此工具向用户提问。调用后本轮回答会暂停，等待用户回答。',
      parameters: {
        type: 'object',
        properties: {
          question: { type: 'string', description: '要问用户的问题' },
          options: {
            type: 'array',
            items: { type: 'string' },
            description: '可选的快捷选项，最多 4 个；没有选项时省略',
          },
        },
        required: ['question'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'node_run',
      description: '编写并运行一段 Node.js 代码。代码只能在 workspace/ 目录内读文件、写文件（Node 权限模型强制限制），适合做计算、批处理、生成文件等。返回退出码与 stdout/stderr。',
      parameters: {
        type: 'object',
        properties: {
          code: { type: 'string', description: '完整可运行的 Node.js 代码。ESM 与 CommonJS 均可。cwd 为 workspace/。' },
          timeout_ms: { type: 'number', description: '超时毫秒数，默认 60000，最大 600000' },
        },
        required: ['code'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'fs_read',
      description: '读取 workspace/ 目录内的文本文件，返回带行号的内容。路径只能是 workspace/ 内的相对路径。',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'workspace/ 内的相对路径，例如 notes/todo.md' },
          offset: { type: 'number', description: '起始行号，从 1 开始，默认 1' },
          limit: { type: 'number', description: '读取行数，默认 400，最大 4000' },
        },
        required: ['path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'fs_write',
      description: '在 workspace/ 目录内写入文本文件，自动创建子目录。路径只能是 workspace/ 内的相对路径。',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'workspace/ 内的相对路径' },
          content: { type: 'string', description: '要写入的完整文本' },
          append: { type: 'boolean', description: '为 true 时追加到文件末尾，默认覆盖' },
        },
        required: ['path', 'content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'fs_list',
      description: '列出 workspace/ 目录内的文件与子目录（不列 .runtime）。',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'workspace/ 内的相对路径，默认 .' },
          recursive: { type: 'boolean', description: '是否递归列出，默认 false' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'render_ui',
      description: '在聊天页面里渲染一个可交互界面（问卷、待办或自定义 HTML/JS）。用户点击后会把回调交给你。' +
        'mode=blocking 时本轮会暂停等待用户操作，拿到结果后继续；mode=nonblocking 时界面常驻，用户操作会作为回调在之后对话中交给你。' +
        '已有组件可用 widget_id 修改后重新渲染。',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: '界面标题' },
          mode: {
            type: 'string',
            enum: ['blocking', 'nonblocking'],
            description: 'blocking：等待用户回答后继续；nonblocking：界面常驻，回调稍后送达',
          },
          template: {
            type: 'string',
            enum: ['survey', 'todo', 'custom'],
            description: 'survey 问卷 / todo 待办 / custom 自定义 HTML+JS，默认 custom',
          },
          widget_id: { type: 'string', description: '可选：传入已有组件 id 以修改并重新渲染' },
          data: {
            type: 'object',
            description: '模板数据。survey: {title, description, questions:[{label, type:"single|multi|text|rating", options:[], max}]}；' +
              'todo: {title, description, items:[{text, done}]}',
          },
          html: { type: 'string', description: 'custom 模板的 HTML 片段（放在 #app 中）' },
          js: {
            type: 'string',
            description: 'custom 模板的 JS。定义 function render({ore, data, widget}) {...}，用 ore.mount(html) 渲染，' +
              '用 ore.on(action, fn) 监听，用 ore.emit(action, payload) 回调给 AI。' +
              '可用 API：text/heading/label/select/button/input/textarea/checkbox/radio/rating/tag/card/list/row/col/space/formValue/status/mount。' +
              '只能使用这些 API，不要臆造其它组件名。',
          },
        },
        required: ['title', 'mode'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'remember',
      description: '把用户明确要求长期记住的信息写入长期记忆。只保存稳定、可复用的事实或偏好，不要保存一次性内容。',
      parameters: {
        type: 'object',
        properties: {
          content: { type: 'string', description: '要记住的完整内容' },
          tags: { type: 'array', items: { type: 'string' }, description: '可选标签' },
        },
        required: ['content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'recall',
      description: '从长期记忆中检索与当前问题相关的内容。回答涉及用户偏好、历史约定或个人信息时先调用。',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: '检索关键词；留空则返回最近的记忆' },
        },
      },
    },
  },
];

function jsonText(value) {
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

async function execRenderUi(args, ctx) {
  const mode = args?.mode === 'blocking' ? 'blocking' : 'nonblocking';
  const template = ['survey', 'todo', 'custom'].includes(args?.template) ? args.template : 'custom';
  const patch = {
    title: args?.title,
    mode,
    template,
    data: args?.data,
    html: args?.html,
    js: args?.js,
  };
  let w = null;
  if (args?.widget_id) {
    w = widgets.patchWidget(args.widget_id, patch);
    if (!w) return `未找到组件：${args.widget_id}`;
  } else {
    w = widgets.createWidget({
      conversationId: ctx?.conversationId,
      title: args?.title || '交互界面',
      mode,
      template,
      html: args?.html || '',
      js: args?.js || '',
      data: args?.data || {},
    });
  }

  const pub = widgets.publicWidget(w);
  ctx?.uiWidgets?.push(pub);
  ctx?.send?.({ type: 'ui', widget: pub });

  if (w.mode !== 'blocking') {
    return `界面已展示给用户（widget_id=${w.id}，标题「${w.title}」）。` +
      '这是非阻塞界面，用户的操作会作为回调在之后的对话中交给你；你无需等待，可以先继续回答。';
  }

  const res = await (ctx?.waitForUi ? ctx.waitForUi(w.id, { timeoutMs: 10 * 60 * 1000 }) : { timeout: true });
  const pushUpdate = () => {
    const fresh = widgets.publicWidget(widgets.getWidget(w.id));
    if (ctx?.uiWidgets && fresh) {
      const idx = ctx.uiWidgets.findIndex((x) => x.id === w.id);
      if (idx >= 0) ctx.uiWidgets[idx] = fresh;
    }
    ctx?.send?.({ type: 'ui_update', widget: fresh });
  };
  if (res?.aborted) return '用户已断开连接，界面等待被取消。';
  if (res?.timeout) {
    widgets.setStatus(w.id, 'expired');
    pushUpdate();
    return `等待用户操作超时（10 分钟），组件 widget_id=${w.id} 仍在页面中，用户之后的操作会作为回调送达。`;
  }
  widgets.setStatus(w.id, 'answered');
  pushUpdate();
  return `用户已在界面中操作：action=${res.action || '(无)'}，payload=${jsonText(res.payload)}。` +
    '请根据该结果继续处理，不要重复渲染同一界面。';
}

export async function executeTool(name, args, ctx = {}) {
  try {
    if (name === 'remember') {
      const m = memory.addMemory(args?.content, args?.tags);
      return m ? `已记住：${m.content}` : '记忆内容为空，未保存';
    }
    if (name === 'recall') {
      const list = memory.searchMemories(args?.query || '', 8);
      if (!list.length) return '没有找到相关记忆';
      return list.map((m, i) => `${i + 1}. ${m.content}`).join('\n');
    }
    if (name === 'node_run') {
      if (!String(args?.code || '').trim()) return '代码不能为空';
      return await workspace.runNode(args.code, { timeoutMs: args?.timeout_ms });
    }
    if (name === 'fs_read') {
      return workspace.readFileText(args?.path || '.', { offset: args?.offset, limit: args?.limit });
    }
    if (name === 'fs_write') {
      return workspace.writeFileText(args?.path || '', args?.content, { append: Boolean(args?.append) });
    }
    if (name === 'fs_list') {
      return workspace.listDir(args?.path || '.', { recursive: Boolean(args?.recursive) });
    }
    if (name === 'render_ui') {
      return await execRenderUi(args, ctx);
    }
    return `未知工具：${name}`;
  } catch (e) {
    return `工具 ${name} 执行失败：${e?.message || e}`;
  }
}
