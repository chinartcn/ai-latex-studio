import * as memory from './memory.js';
import * as workspace from './workspace.js';
import * as widgets from './widgets.js';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { renderLatex } from './render.js';
import { evaluateExpression, formatNumber } from './math.js';

export const TOOL_DEFS = [
  {
    type: 'function',
    function: {
      name: 'ask_user',
      description: '向用户提问以补充信息、确认选项或做决定。这是阻塞式提问：本轮会暂停并等待用户回答，回答会作为工具结果返回给你，然后本轮继续。',
      parameters: {
        type: 'object',
        properties: {
          question: { type: 'string', description: '要问用户的问题' },
          options: {
            type: 'array',
            description: '可选的快捷选项，最多 6 个。每项可以是字符串，也可以是 {label, value} 对象；没有选项时省略',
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
      name: 'math_eval',
      description: '计算数学表达式，支持变量、常量与常见函数（sin/cos/tan/sqrt/ln/log/exp/min/max 等）、幂 ^、阶乘 !。返回数值结果，适合精确核算。',
      parameters: {
        type: 'object',
        properties: {
          expression: { type: 'string', description: '数学表达式，例如 (3+4)*2^3 或 sin(pi/2)+sqrt(16)' },
          variables: {
            type: 'object',
            description: '可选变量表，如 {"x": 2, "y": 3.5}；表达式里可以直接使用这些名字',
          },
        },
        required: ['expression'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'latex_render',
      description: '在本地用 TeX 引擎编译 LaTeX 并直接把结果图显示在对话里。适合行间公式、TikZ 图、表格、数学推导排版；比纯文本公式更清晰。编译失败会返回日志。',
      parameters: {
        type: 'object',
        properties: {
          latex: { type: 'string', description: 'LaTeX 源码。可以是公式（如 \\frac{a}{b}）、TikZ 环境，或完整 \\documentclass 文档；不要包 ``` 代码围栏' },
          title: { type: 'string', description: '可选标题，显示在结果卡片上' },
        },
        required: ['latex'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'math_plot',
      description: '在本地用 pgfplots 绘制一元函数图像，编译成矢量图并显示在对话里。适合展示函数走势、极值、交点等。',
      parameters: {
        type: 'object',
        properties: {
          expression: { type: 'string', description: '以 x 为自变量的函数表达式，例如 x^2-2*x+1、sin(x)、exp(-x^2)' },
          xmin: { type: 'number', description: 'x 轴最小值，默认 -5' },
          xmax: { type: 'number', description: 'x 轴最大值，默认 5' },
          ymin: { type: 'number', description: '可选：y 轴最小值' },
          ymax: { type: 'number', description: '可选：y 轴最大值' },
          title: { type: 'string', description: '可选标题' },
          samples: { type: 'number', description: '采样点数，默认 220，范围 20-800' },
        },
        required: ['expression'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'render_ui',
      description: '在聊天页面里渲染一个可交互界面（问卷、待办或自定义 HTML/JS）。用户操作后会把回调交给你，界面默认会自动折叠；' +
        '如果想保持展开，在 JS 里调用 ore.config({keepOpen:true})。' +
        'mode=blocking 时本轮会暂停等待用户操作，拿到结果后继续；mode=nonblocking 时界面常驻，用户操作会作为回调在之后对话中交给你。' +
        '每次渲染都会返回 widget_id。可用 list_ui 查看本会话已有组件，再用 widget_id 修改后重新渲染。',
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
          widget_id: { type: 'string', description: '可选：已有组件 id（也可写成 ui_id），修改并重新渲染' },
          ui_id: { type: 'string', description: 'widget_id 的别名' },
          data: {
            type: 'object',
            description: '模板数据。survey: {title, description, questions:[{label, type:"single|multi|text|rating", options:[], max}]}；' +
              'todo: {title, description, items:[{text, done}]}',
          },
          html: { type: 'string', description: 'custom 模板的 HTML 片段（放在 #app 中）。其中的 <script> 会被延迟到运行环境之后执行' },
          js: {
            type: 'string',
            description: 'custom 模板的 JS。定义 function render({ore, data, widget}) {...}，用 ore.mount(html) 渲染，' +
              '用 ore.on(action, fn) 监听，用 ore.emit(action, payload) 回调给 AI。' +
              '可用 API：text/heading/label/select/button/input/textarea/checkbox/radio/rating/tag/card/list/row/col/space/formValue/status/mount/config。' +
              '只想使用这些 API，不要臆造其它组件名。ore.config({keepOpen:true}) 可让操作后不自动折叠。',
          },
          file: {
            type: 'string',
            description: '可选：从 workspace/ 内的文件加载界面。.html 作为 html，.js 作为 js，.json 可包含 {title, html, js, data, template, mode}',
          },
          html_file: { type: 'string', description: '可选：从 workspace/ 读取 HTML 文件' },
          js_file: { type: 'string', description: '可选：从 workspace/ 读取 JS 文件' },
        },
        required: ['title', 'mode'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_ui',
      description: '列出当前对话中所有通过 render_ui 创建的交互组件，包括 id、标题、模板、模式、状态、版本和最近的回调。修改或再次展示已有组件时，先调用它拿到 widget_id。',
      parameters: {
        type: 'object',
        properties: {
          limit: { type: 'number', description: '最多列出多少个，默认 20' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'remember',
      description: '把用户明确要求长期记住的信息写入长期记忆。必须提供简短标题。只保存稳定、可复用的事实或偏好，不要保存一次性内容。',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: '记忆标题，简短概括（必填，不能为空）' },
          content: { type: 'string', description: '要记住的完整内容' },
          tags: { type: 'array', items: { type: 'string' }, description: '可选标签' },
        },
        required: ['title', 'content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'recall',
      description: '从长期记忆中检索完整内容。系统只自动提供记忆标题；需要正文、细节或用户偏好时调用此工具。',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: '检索关键词（会匹配标题和正文）；留空则返回最近的记忆' },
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

const UI_FILE_MAX = 256 * 1024;

function readUiFile(rel) {
  const p = workspace.safePath(String(rel || ''));
  const st = fs.statSync(p);
  if (!st.isFile()) throw new Error(`不是文件：${rel}`);
  if (st.size > UI_FILE_MAX) throw new Error(`界面文件不能超过 256KB：${rel}`);
  return { ext: path.extname(p).toLowerCase(), text: fs.readFileSync(p, 'utf8') };
}

function stripCodeFence(src) {
  const s = String(src || '').trim();
  const m = /^```[a-zA-Z0-9_+-]*\s*\n([\s\S]*?)\n?```$/.exec(s);
  return m ? m[1] : s;
}

function normalizeTex(raw) {
  let s = stripCodeFence(raw).trim();
  if (/^\$\$[\s\S]*\$\$$/.test(s)) s = s.slice(2, -2).trim();
  else if (/^\\\[[\s\S]*\\\]$/.test(s)) s = s.slice(2, -2).trim();
  else if (/^\$[^$\n]+\$$/.test(s)) s = s.slice(1, -1).trim();
  // 纯公式没有数学环境，需要补 \[...\]；TikZ / 完整文档保持原样
  const structural = /\\documentclass|\\begin\s*\{/.test(s);
  return structural ? s : `\\[${s}\\]`;
}

function texEscape(text) {
  const map = { '\\': '\\textbackslash{}', '{': '\\{', '}': '\\}', '%': '\\%', '#': '\\#', '$': '\\$', '&': '\\&', '_': '\\_', '^': '\\^{}', '~': '\\~{}' };
  return String(text || '').replace(/[\\{}%#$&_^~]/g, (c) => map[c]);
}

function publishMath(ctx, { tex, title, svg }) {
  const item = {
    id: `math_${crypto.randomUUID ? crypto.randomUUID().replace(/-/g, '').slice(0, 10) : Date.now().toString(36)}`,
    title: String(title || '数学图形').slice(0, 80),
    tex,
    svg,
    createdAt: new Date().toISOString(),
  };
  ctx?.mathItems?.push(item);
  ctx?.send?.({ type: 'math', math: item });
  return item;
}

async function execLatexRender(args, ctx) {
  const tex = normalizeTex(args?.latex);
  if (!tex) return 'LaTeX 源码不能为空';
  const res = await renderLatex(tex);
  if (res.kind === 'unavailable') {
    return `未能本地编译：${res.reason}\n请改用 Markdown 的 $$...$$ 直接输出公式（前端会用 KaTeX 渲染）。`;
  }
  if (res.kind !== 'svg') {
    return `LaTeX 编译失败：${res.error || '未知错误'}\n${(res.log || '').slice(-2500)}`;
  }
  const item = publishMath(ctx, { tex, title: args?.title, svg: res.svg });
  return `已本地编译并显示在对话中（math_id=${item.id}，标题「${item.title}」）。不要重复渲染同一内容。`;
}

async function execMathPlot(args, ctx) {
  const raw = String(args?.expression || '').trim();
  if (!raw) return '函数表达式不能为空';
  const expr = raw.replace(/\\(sin|cos|tan|asin|acos|atan|ln|log|exp|sqrt|abs|pi)\b/g, '$1');
  if (!/^[0-9a-zA-Z_+\-*/^().,\s]+$/.test(expr)) {
    return '函数表达式只支持 x、数字、+-*/^、括号和常见函数（sin/cos/tan/sqrt/exp/ln/abs 等）';
  }
  if (!/\bx\b/.test(expr)) return '表达式里需要包含自变量 x，例如 x^2-2*x';
  const num = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);
  const xmin = num(args?.xmin, -5);
  const xmax = num(args?.xmax, 5);
  if (!(xmax > xmin)) return 'xmax 必须大于 xmin';
  if (xmax - xmin > 200) return 'x 轴范围不能超过 200';
  const samples = Math.max(20, Math.min(800, Math.round(num(args?.samples, 220))));
  const opts = [
    'width=11cm', 'height=6.5cm', 'axis lines=middle', 'grid=both',
    'xlabel={$x$}', 'ylabel={$y$}',
    `domain=${xmin}:${xmax}`, `samples=${samples}`,
    'trig format plots=rad', `xmin=${xmin}`, `xmax=${xmax}`,
  ];
  if (args?.ymin !== undefined && Number.isFinite(Number(args.ymin))) opts.push(`ymin=${Number(args.ymin)}`);
  if (args?.ymax !== undefined && Number.isFinite(Number(args.ymax))) opts.push(`ymax=${Number(args.ymax)}`);
  const title = String(args?.title || '').trim();
  if (title) opts.push(`title={${texEscape(title)}}`);
  const tex = `\\begin{tikzpicture}
\\begin{axis}[${opts.join(',')}]
\\addplot[blue,thick] {${expr}};
\\end{axis}
\\end{tikzpicture}`;
  const res = await renderLatex(tex);
  if (res.kind === 'unavailable') {
    return `未能本地绘制：${res.reason}\n请改用 Markdown 描述函数，或输出 TikZ 代码。`;
  }
  if (res.kind !== 'svg') {
    return `函数绘图编译失败：${res.error || '未知错误'}\n${(res.log || '').slice(-2500)}`;
  }
  const item = publishMath(ctx, { tex, title: title || `函数图像：${raw}`, svg: res.svg });
  return `已绘制并显示函数 y=${raw}（x ∈ [${xmin}, ${xmax}]，math_id=${item.id}）。不要重复绘制同一函数。`;
}

async function execRenderUi(args, ctx) {
  let mode = args?.mode === 'blocking' ? 'blocking' : 'nonblocking';
  let template = ['survey', 'todo', 'custom'].includes(args?.template) ? args.template : undefined;
  let title = args?.title;
  let data = args?.data;
  let html = args?.html;
  let js = args?.js;
  const loadedFiles = [];

  const files = [];
  if (args?.file) files.push(args.file);
  if (args?.html_file) files.push(args.html_file);
  if (args?.js_file) files.push(args.js_file);
  for (const rel of files) {
    const { ext, text } = readUiFile(rel);
    loadedFiles.push(rel);
    if (ext === '.json') {
      let obj;
      try { obj = JSON.parse(text); } catch { throw new Error(`JSON 解析失败：${rel}`); }
      if (obj.title && title == null) title = String(obj.title);
      if (obj.mode && args?.mode == null) mode = obj.mode === 'blocking' ? 'blocking' : 'nonblocking';
      if (obj.template && args?.template == null) template = obj.template;
      if (obj.data && data == null) data = obj.data;
      if (obj.html && html == null) html = String(obj.html);
      if (obj.js && js == null) js = String(obj.js);
    } else if (ext === '.js' || ext === '.mjs') {
      js = text;
    } else if (ext === '.html' || ext === '.htm') {
      html = text;
    } else {
      throw new Error(`不支持的文件类型：${ext || '(无扩展名)'}，请使用 .html / .js / .json`);
    }
  }
  if (files.length) template = template || 'custom';

  const widgetId = args?.widget_id || args?.ui_id;
  const patch = { title, mode, data, html, js };
  if (template !== undefined) patch.template = template;
  let w = null;
  if (widgetId) {
    w = widgets.patchWidget(widgetId, patch);
    if (!w) return `未找到组件：${widgetId}`;
  } else {
    w = widgets.createWidget({
      conversationId: ctx?.conversationId,
      title: title || '交互界面',
      mode,
      template: template || 'custom',
      html: html || '',
      js: js || '',
      data: data || {},
    });
  }

  const pub = widgets.publicWidget(w);
  ctx?.uiWidgets?.push(pub);
  ctx?.send?.({ type: 'ui', widget: pub });

  const where = loadedFiles.length ? `，来源文件 ${loadedFiles.join('、')}` : '';
  if (w.mode !== 'blocking') {
    return `界面已展示给用户（widget_id=${w.id}，标题「${w.title}」，版本 ${w.version}${where}）。` +
      '这是非阻塞界面，用户的操作会作为回调在之后的对话中交给你；你无需等待，可以先继续回答。' +
      '之后可用 list_ui 找到它，再用 render_ui 传 widget_id 修改。';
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
  return `用户已在界面中操作：widget_id=${w.id}，action=${res.action || '(无)'}，payload=${jsonText(res.payload)}。` +
    '请根据该结果继续处理，不要重复渲染同一界面。';
}

function execListUi(ctx, args) {
  const limit = Math.max(1, Math.min(50, Number(args?.limit) || 20));
  const list = widgets.listWidgets(ctx?.conversationId).slice(-limit);
  if (!list.length) return '本会话还没有通过 render_ui 创建的组件。';
  return list.map((w) => {
    const cbs = (Array.isArray(w.callbacks) ? w.callbacks : []).slice(-3);
    const cbText = cbs.length
      ? '；最近回调：' + cbs.map((c) => `${c.action}${c.delivered ? '(已交付)' : '(待交付)'}`).join('、')
      : '';
    return `- widget_id=${w.id} 标题「${w.title}」模板=${w.template} 模式=${w.mode} 状态=${w.status} 版本=${w.version} 更新=${w.updatedAt}${cbText}`;
  }).join('\n') + '\n需要修改或再次展示时，用 render_ui 并传对应的 widget_id。';
}

export async function executeTool(name, args, ctx = {}) {
  try {
    if (name === 'remember') {
      const m = memory.addMemory(args?.title, args?.content, args?.tags);
      return m ? `已记住「${m.title}」：${m.content}` : '标题和内容都不能为空，未保存';
    }
    if (name === 'recall') {
      const list = memory.searchMemories(args?.query || '', 8);
      if (!list.length) return '没有找到相关记忆';
      return list.map((m, i) => `${i + 1}. 【${m.title}】${m.content}`).join('\n');
    }
    if (name === 'math_eval') {
      const expr = String(args?.expression || '').trim();
      if (!expr) return '表达式不能为空';
      const vars = args?.variables && typeof args.variables === 'object' ? args.variables : {};
      try {
        const value = evaluateExpression(expr, vars);
        const varText = Object.keys(vars).length ? `（变量：${JSON.stringify(vars)}）` : '';
        return `${expr} = ${formatNumber(value)}${varText}`;
      } catch (e) {
        return `计算失败：${e?.message || e}`;
      }
    }
    if (name === 'latex_render') {
      return await execLatexRender(args, ctx);
    }
    if (name === 'math_plot') {
      return await execMathPlot(args, ctx);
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
    if (name === 'list_ui') {
      return execListUi(ctx, args);
    }
    return `未知工具：${name}`;
  } catch (e) {
    return `工具 ${name} 执行失败：${e?.message || e}`;
  }
}
