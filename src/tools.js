import * as memory from './memory.js';
import * as agents from './agents.js';
import * as workspace from './workspace.js';
import * as widgets from './widgets.js';
import * as store from './store.js';
import * as jobs from './jobs.js';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { renderLatex } from './render.js';
import { evaluateProgram, formatNumber } from './math.js';
import { symbolicCompute } from './symbolic.js';
import { runMathScript, createMathSession, getMathSession, deleteMathSession, resetMathSession, publicMathSession, evalMathSession, listMathSessions } from './mathdsl.js';
import { chartFromFile, normalizeChart, CHART_TYPES } from './charts.js';
import * as canvas from './canvas.js';
import { webSearch, webFetch } from './search.js';
import { runShell, isDangerousCommand } from './shell.js';
import * as extensions from './extensions.js';
import * as logs from './logs.js';
import { PATHS, getSettings, UPLOAD_TTL_MS } from './config.js';

export const TOOL_DEFS = [
  {
    type: 'function',
    function: {
      name: 'list_artifacts',
      description: '列出当前对话里所有带 id 的产物：后台任务（job_）、LaTeX/数学图（math_）、SVG（svg_）、交互界面（widget id）、上传文件、提问（ask_）。',
      parameters: {
        type: 'object',
        properties: {
          kind: { type: 'string', enum: ['job', 'latex', 'svg', 'ui', 'ask', 'file'], description: '可选：只看某一类' },
          limit: { type: 'number', description: '最多列出多少个，默认 60' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'inspect_artifact',
      description: '按 id 查看产物详情。job_ 可查看后台任务的代码、进度、stdout/stderr 和退出码；math_ 查看 LaTeX 源码；svg_ 查看 SVG 源码；widget 查看界面配置；ask_ 查看问答。',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'string', description: '产物 id，例如 job_xxx、math_xxx、svg_xxx、ask_xxx 或 widget id' },
        },
        required: ['id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'reuse_artifact',
      description: '按 id 再次调用产物：job_ 重新运行该任务（可指定前台/后台）；math_ 重新编译并显示该 LaTeX；svg_ 返回 SVG 源码以便复用/修改；widget id 重新展示该界面；ask_ 返回原问题与回答。',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'string', description: '要再次调用的产物 id' },
          background: { type: 'boolean', description: '仅 job_ 有效：是否再次放到后台运行，默认 false' },
          timeout_ms: { type: 'number', description: '仅 job_ 有效：超时毫秒数' },
        },
        required: ['id'],
      },
    },
  },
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
      description: '编写并运行一段 Node.js 代码。代码只能在 workspace/ 目录内读文件、写文件（Node 权限模型强制限制），适合做计算、批处理、生成文件等。设置 background=true 可在后台运行并立即返回 job_id，之后用 inspect_artifact 查看进度。默认禁止 child_process；需要调用 python/ffmpeg 等外部程序时设置 allow_child_process=true，会先弹窗请求用户确认。',
      parameters: {
        type: 'object',
        properties: {
          code: { type: 'string', description: '完整可运行的 Node.js 代码。ESM 与 CommonJS 均可。cwd 为 workspace/。' },
          timeout_ms: { type: 'number', description: '超时毫秒数。前台默认 60000；后台默认 600000，最大 3600000' },
          background: { type: 'boolean', description: '是否在后台运行。适合长任务：立即返回 job_id，不阻塞本轮' },
          allow_child_process: { type: 'boolean', description: '允许代码使用 child_process 启动外部程序（python/ffmpeg 等）；需要用户弹窗确认' },
        },
        required: ['code'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'fs_read',
      description: '读取 workspace/ 目录内的文本文件，返回带行号的内容。路径只能是 workspace/ 内的相对路径（也接受 workspace/ 前缀）；找不到时会按文件名自动定位唯一的同名文件。',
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
      description: '在 workspace/ 目录内写入文本文件，自动创建子目录。路径只能是 workspace/ 内的相对路径（也接受 workspace/ 前缀，会写到 workspace 根目录，避免生成嵌套目录）。',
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
      name: 'fs_edit',
      description: '修改 workspace/ 内的文本文件，支持三种方式：1) old_string/new_string 精确替换；2) diff 传 unified diff 或 git diff（含 ---/+++/@@ 头）；3) diff_path 指向 workspace/ 内的 .diff/.patch 文件。内置 jsdiff 应用。局部修改优先用本工具，避免整文件重写；新建文件或整文件重写请用 fs_write。',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'workspace/ 内的相对路径；用 old_string 时必填，diff 可从文件头推断' },
          old_string: { type: 'string', description: '要替换的原文本，必须与文件完全一致（含缩进与换行）' },
          new_string: { type: 'string', description: '替换后的文本；传空字符串表示删除这段内容' },
          replace_all: { type: 'boolean', description: '为 true 时替换所有匹配；默认只允许唯一匹配' },
          diff: { type: 'string', description: 'unified diff / git diff 文本；与 old_string 二选一。多文件 diff 会按文件头依次应用' },
          diff_path: { type: 'string', description: 'workspace/ 内的 diff / patch 文件路径（如 patches/fix.diff）；与 diff 二选一，读取后按 diff 应用' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'fs_list',
      description: '列出 workspace/ 目录内的文件与子目录（不列 .runtime）。返回的路径可直接作为 fs_read / fs_write 的 path。',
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
      description: '使用 mathjs 计算数学表达式，支持变量、常量、常见函数（sin/cos/tan/tanh/sqrt/ln/log/exp/sigmoid 等）、幂 ^、取模 %、阶乘 !、隐式乘法（2pi、3x）。' +
        '支持用分号或换行分隔多条语句和赋值，例如 "t=1; z=0; sigma=1/(1+exp(-z)); dLdz=sigma-t"，后面的语句可使用前面的变量；返回每条赋值的结果。普通数值计算优先使用本工具；符号运算请用 math_symbolic。',
      parameters: {
        type: 'object',
        properties: {
          expression: { type: 'string', description: '数学表达式或由分号/换行分隔的多条语句，支持 name = 表达式 赋值，例如 (3+4)*2^3 或 t=1; sigma=1/(1+exp(-t))' },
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
      name: 'math_symbolic',
      description: '符号计算（nerdamer）：化简、展开、因式分解、解方程、求导、积分、定积分、极限、代入，结果会自动渲染成 LaTeX 图。' +
        'expression 支持用分号或换行写多条赋值语句，会按顺序代入；simplify/expand/factor 逐条处理，其它运算对最后一条表达式执行。' +
        '仅用于符号运算；纯数值计算请用 math_eval。',
      parameters: {
        type: 'object',
        properties: {
          operation: {
            type: 'string',
            enum: ['simplify', 'expand', 'factor', 'solve', 'diff', 'integrate', 'defint', 'limit', 'substitute'],
            description: '运算类型：simplify 化简 / expand 展开 / factor 因式分解 / solve 解方程 / diff 求导 / integrate 不定积分 / defint 定积分 / limit 极限 / substitute 代入',
          },
          expression: {
            type: 'string',
            description: '符号表达式或方程，例如 (x^2-1)/(x-1)、x^2-5*x+6=0；' +
              '也可写赋值脚本，如 t=1; s=1/(1+exp(-z)); L=-t*log(s)-(1-t)*log(1-s)，会按顺序代入，最后一条作为求导/积分等运算的目标',
          },
          variable: { type: 'string', description: '自变量或求解变量，默认 x' },
          order: { type: 'number', description: '仅 diff：求导阶数，默认 1，最大 10' },
          lower: { type: 'string', description: '仅 defint：积分下限，可写 0、pi、-inf' },
          upper: { type: 'string', description: '仅 defint：积分上限，可写 1、pi、inf' },
          at: { type: 'string', description: '仅 limit：趋近点，可写 0、pi、inf' },
          substitutions: { type: 'object', description: '仅 substitute：代入表，例如 {"x":2,"y":"a+1"}' },
          render: { type: 'boolean', description: '是否把结果编译成 LaTeX 图，默认 true；false 时只求解不画图' },
        },
        required: ['operation', 'expression'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'math',
      description: '执行 .math 脚本（Math DSL）：支持数值表达式、变量、简单函数 f(x)=...、代码块 def/export def/return、import 其他 .math；高级支持 simplify/expand/factor/solve/diff/integrate/defint/limit/subst 符号命令；控制流支持 if/else if/else、for、while、break、continue。内置 point/linspace/sample 可生成绘图像素点；数值变量会自动代入符号命令，符号结果可赋值后继续使用。默认只求解不画图；render:true 时只渲染最后一个符号结果；timeout 可自定义执行超时（秒）。code 与 file 二选一。',
      parameters: {
        type: 'object',
        properties: {
          code: { type: 'string', description: '.math 脚本内容；与 file 二选一。支持 def、export def、import "other.math"、return' },
          file: { type: 'string', description: 'workspace/ 内的 .math 文件路径；与 code 二选一。文件内的相对 import 以该文件目录为基准' },
          render: { type: 'boolean', description: '默认 false（只求解不画图）；true 时编译并显示最后一个符号结果' },
          timeout: { type: 'number', description: '执行超时时间（秒），默认 30，范围 0.5-600' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'math_console',
      description: '开启一个 .math 交互区（REPL 面板）：面板里可以反复输入并执行 .math 代码，变量、函数、import 在会话内持续保留。action=open 创建面板并返回 session_id；之后在面板里直接执行，或再次用 action=eval 传 session_id+code 继续调用；action=reset 清空，action=close 关闭。',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['open', 'eval', 'reset', 'close', 'list'], description: '默认 open；eval 在已有交互区执行代码；reset 清空变量；close 关闭；list 列出交互区' },
          session_id: { type: 'string', description: 'action=eval/reset/close 时的交互区 id（ms_xxx）' },
          code: { type: 'string', description: 'action=open 时可选：先执行一段初始代码；action=eval 时必填' },
          title: { type: 'string', description: '交互区标题，默认「.math 交互区」' },
          show: { type: 'boolean', description: 'action=eval 后是否刷新面板，默认 true' },
        },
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
      name: 'chart',
      description: '用 Chart.js 在对话中直接展示图表，支持柱状图、折线图、饼图、环形图、雷达图、极坐标图、散点和气泡图。数据可直接传 data（{labels,datasets}、记录数组或 {labels,series}），也可用 file 读取 workspace/ 内的 .json / .csv / .tsv 文件。',
      parameters: {
        type: 'object',
        properties: {
          type: { type: 'string', enum: CHART_TYPES, description: '图表类型，默认 bar' },
          title: { type: 'string', description: '可选标题' },
          data: { description: '图表数据：{labels,datasets}、记录数组（如 [{month:"1月",sales:12}]）或 {labels,series:[{name,data}]}' },
          file: { type: 'string', description: 'workspace/ 内的数据文件：.json（Chart.js 配置或记录数组）、.csv / .tsv（首行表头）' },
          options: { type: 'object', description: '可选：Chart.js options，会与默认主题合并' },
          height: { type: 'number', description: '画布高度（像素），默认 320，范围 160-800' },
          placement: { type: 'string', enum: ['inline', 'float'], description: 'inline（默认，显示在对话里）或 float（页面悬浮窗）' },
          float: { type: 'object', description: 'placement=float 时的初始位置 {x,y,w,h}' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'canvas',
      description: '用 @napi-rs/canvas 创建和绘制位图画布。先 action=create 创建空白画布，之后用 action=draw 传 canvas_id 和 ops 多次追加绘制，或用 action=script 执行 JS/DSL，或 action=run 运行 workspace 里的 .canvas 文件；action=def 可定义可复用图形（如苹果），之后用 {op:"call",name:"apple"} 或脚本里 apple(x,y) 调用。action=render 显示当前画布，action=save 保存为图片文件；默认字体为内置 Minecraft。',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['create', 'draw', 'script', 'run', 'def', 'vars', 'read', 'render', 'save', 'info', 'list', 'delete'], description: 'create 新建并显示画板；draw 追加绘制；script 执行 JS/DSL 绘图；run 运行 .canvas 文件；def 定义可复用图形；vars 设置/查看画布变量；read 读取并显示当前画布（不写入 workspace）；render 显示当前画布；save 保存为图片；info 查看信息；list 列出画布；delete 删除' },
          canvas_id: { type: 'string', description: 'create 返回的画布 id（cv_xxx），draw/script/run/def/read/render/save/info/delete 时必填' },
          width: { type: 'number', description: 'create：宽度，默认 800，32-2048' },
          height: { type: 'number', description: 'create：高度，默认 480，32-2048' },
          background: { type: 'string', description: 'create：背景色，默认 #ffffff；填 transparent 表示透明' },
          ops: {
            type: 'array',
            items: {
              type: 'object',
              required: ['op'],
              properties: {
                op: { type: 'string', enum: ['rect', 'circle', 'ellipse', 'line', 'bezier', 'spline', 'curve', 'polygon', 'polyline', 'arc', 'star', 'plot', 'implicit', 'text', 'path', 'image', 'background', 'clear', 'script', 'call', 'shape'], description: '操作类型，必填' },
              },
            },
            description: 'draw：操作数组，每个元素必须带 op 字段；也可以是 JSON 字符串。rect{x,y,w,h,fill?,stroke?,lineWidth?,radius?}、circle{x,y,r,fill?,stroke?}、ellipse{x,y,w,h}（x,y 为左上角）或 ellipse{cx,cy,rx,ry}、line{x,y,x2,y2,stroke?,lineWidth?,dash?}、bezier{points:[[x1,y1],[c1x,c1y],[c2x,c2y],[x2,y2]]} 或 bezier{x1,y1,c1x,c1y,c2x,c2y,x2,y2}（三次贝塞尔曲线）、spline/curve{points:[[x,y],...],closed?,tension?,stroke?}（经过所有点的平滑多点曲线）、polygon/polyline{points:[[x,y],...],fill?,stroke?}、arc{x,y,r,start?,end?,pie?,fill?,stroke?}（弧度）、star{x,y,outerR,points?,innerR?,rotation?,fill?,stroke?}、call/shape{name,args?:[...]}（调用 action=def 定义的图形）、plot{expression,variable?（默认 x）,xmin?,xmax?,ymin?,ymax?,samples?,x?,y?,w?,h?,stroke?/color?,lineWidth?,dash?}（绘制 y=f(x)，自动确定纵轴范围；也可用 curves:[{expression,color?},...] 画多条彩色曲线）、implicit{expression（如 x^2+y^2=1）,variable?,xmin?,xmax?,ymin?,ymax?,samples?,colors?,stroke?}（用 nerdamer 解出 y 分支绘制二维隐式曲线）、text{text,x,y,size?,font?,color?,align?,baseline?,maxWidth?}、path{d,fill?,stroke?}、image{path,x,y,w?,h?}（path 支持 workspace 相对路径、本机绝对路径、http(s) URL 或 data:image base64）、background{color}、clear{}、script{code}；颜色用 #rrggbb / rgba(...)',
          },
          code: { type: 'string', description: 'script：执行的 JS/DSL 代码。可用 ctx、canvas、width、height；图形函数可直接调用 rect/circle/ellipse/line/bezier/spline/curve/polygon/polyline/arc/star/plot/implicit/text/path/image/clear/background/call/draw/loadImage，也可用 ore.* 等价写法；支持 def name(x,y){...} 定义图形、import "other.canvas" 引入其他画布文件，以及 if/for/while/let 等 JS 控制流与计算；异步可用 await，例如 await image("https://example.com/a.png", 10, 10, 80, 80)（支持 URL / data URI / 本地路径）' },
          name: { type: 'string', description: 'def：图形名（如 apple）；call 操作里也用它引用' },
          params: { type: 'string', description: 'def：参数列表，如 "x, y, scale = 1"；也可传数组 ["x","y","scale = 1"]' },
          body: { type: 'string', description: 'def：图形绘制代码（JS/DSL），可调用其他图形函数；传 null 删除该定义' },
          vars: { type: 'object', description: 'vars：设置画布变量，如 {"primary":"#e11d48","r":120}；之后 ops 里用 "{{primary}}" 或 "$primary" 引用，脚本里用 vars.primary 或 setVar("primary","#e11d48")；值设为 null 可删除' },
          path: { type: 'string', description: 'save：保存到 workspace 的相对路径，默认 canvas/<canvas_id>.png；run：要运行的 .canvas 文件路径（workspace 相对路径，如 canvas/shapes.canvas）' },
          title: { type: 'string', description: '显示标题（render/draw/script/run/read 时可选）' },
          show: { type: 'boolean', description: 'draw/script/read 后是否显示，默认 true；画板会自动刷新' },
        },
        required: ['action'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_image',
      description: '读取图片并显示在对话中。path 支持 workspace 相对路径、本机绝对路径、http(s) 图片 URL 或 data:image base64；支持 png/jpg/webp/gif/bmp/svg；返回图片尺寸、格式与大小，外部图片会复制到 workspace/images/ 后展示。',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: '图片路径：workspace 相对路径、本机绝对路径、http(s) 图片 URL 或 data:image base64' },
          title: { type: 'string', description: '显示标题，默认使用文件名' },
          max_width: { type: 'number', description: '可选：宽度超过该值时等比缩小（输出 PNG）' },
          show: { type: 'boolean', description: '是否显示在对话中，默认 true' },
        },
        required: ['path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'spawn_agent',
      description: '创建一个子 agent 在后台执行任务，立即返回 agent_id，不阻塞当前对话。' +
        '子 agent 有独立的工具轮次上限，可通过 agent_send 与主 agent 或其它子 agent 通信；完成后结果会作为消息交给主 agent。',
      parameters: {
        type: 'object',
        properties: {
          task: { type: 'string', description: '交给子 agent 的完整任务描述，写清目标、约束和期望输出' },
          name: { type: 'string', description: '可选名称，便于后续 agent_send / agent_list 识别' },
          max_rounds: { type: 'number', description: '可选：该子 agent 自己的工具轮次上限，默认 80，最大 400；达到上限会提示主 agent 是否继续' },
        },
        required: ['task'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'agent_send',
      description: '给主 agent 或某个子 agent 发送运行时消息。to 可以是 "main"、agent_id 或子 agent 名称。',
      parameters: {
        type: 'object',
        properties: {
          to: { type: 'string', description: '目标："main"、agent_id 或子 agent 名称' },
          message: { type: 'string', description: '要发送的消息内容' },
        },
        required: ['to', 'message'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'agent_inbox',
      description: '读取发给当前 agent 的消息（读取后清空）。wait_ms > 0 时会等待新消息，超时后返回空。',
      parameters: {
        type: 'object',
        properties: {
          wait_ms: { type: 'number', description: '可选：最长等待毫秒数，默认 0（立即返回），最大 300000' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'agent_list',
      description: '列出本会话所有子 agent 的 id、名称、状态、轮次和最近结果。',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'save_svg',
      description: '把已编译的 SVG 保存到 workspace/ 里的本地文件。id 可以是 math_ 开头的数学图，或 svg_ 开头的 SVG 图形；path 必须以 .svg 结尾。' +
        '保存后可在 render_ui 中用 ore.svg("路径") 内嵌。',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'string', description: '已编译产物的 id，例如 math_xxx 或 svg_xxx' },
          path: { type: 'string', description: 'workspace/ 内的保存路径，例如 figures/plot.svg' },
        },
        required: ['id', 'path'],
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
        'placement=float 时界面作为页面悬浮窗常驻，可拖动、刷新后自动恢复，用 close_ui 关闭。' +
        '界面内可用 ore.pageInfo() 读取当前会话信息（标题、是否生成中、子 agent、悬浮窗列表等）。' +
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
          placement: {
            type: 'string',
            enum: ['inline', 'float'],
            description: 'inline：内联在消息里（默认）；float：作为页面悬浮窗常驻，刷新页面后自动恢复，可用 close_ui 关闭。',
          },
          float: {
            type: 'object',
            description: 'placement=float 时可选的初始位置与尺寸：{x,y,w,h}（像素）。不填则自动摆放。',
            properties: {
              x: { type: 'number' }, y: { type: 'number' }, w: { type: 'number' }, h: { type: 'number' },
            },
          },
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
              '可用 API：text/heading/label/select/button/input/textarea/checkbox/radio/rating/tag/card/cardBody/katex/svg/loadSvg/inlineSvg/list/row/col/space/formValue/status/mount/config。' +
              '公式可用 ore.katex("x^2",{displayMode:true})，普通文本里的 $...$ 会自动用 KaTeX 渲染。' +
              'SVG 可用 ore.svg("figures/a.svg",{height:180}) 内嵌 workspace 文件。' +
              '当前会话信息用 ore.pageInfo()（返回 Promise，包含 title/generating/agents/windows 等）。' +
              '页面钩子：ore.onPage(event, fn) 订阅 conversation:change/generate/message/theme:change/agents:update/windows:update/page:init，返回取消函数；' +
              '页面修改：ore.pageAction(action, payload) 返回 Promise，支持 scrollBottom/setDraft/sendMessage/setTheme/openSettings/openEditor/openMemory/openWindow/closeWindow/refresh/getInfo。' +
              '只想使用这些 API，不要臆造其它组件名。ore.config({keepOpen:true}) 可让操作后不自动折叠。' +
              'data 可能缺少字段：数组必须用 Array.isArray(x) ? x : [] 或 ore.array(x) 兜底，禁止直接对可能不存在的字段调用 .map，否则脚本会报错。' +
              '脚本出错会自动回传给模型，修复时用同一个 widget_id。',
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
      name: 'show_artifact',
      description: '在聊天里展示一张「产物卡片」（公式图 / TikZ / SVG / 文件 / 任务），卡片带预览，用户可点击查看、下载、复制源码或发送到编辑器。' +
        'id 可先用 list_artifacts 获取（math_xxx / svg_xxx / 上传文件 id），也可以直接传 workspace 相对路径（如 feedback/report.md）或 file:路径。' +
        '适合在生成图形、写入文件或用户上传文件后主动展示结果。',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'string', description: '产物 id（math_xxx / svg_xxx / 文件 id），或 workspace 相对路径 / file:路径' },
          float: { type: 'boolean', description: '是否以悬浮窗形式展示（默认内联卡片）' },
        },
        required: ['id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'show_artifacts',
      description: '把多个产物展示成一张「产物集合卡片」，每项可单独查看 / 下载。' +
        'items 里每项可以是产物 id（math_xxx / svg_xxx / 上传文件 id）、workspace 相对路径（如 feedback/a.md）或 file:路径。' +
        '适合一次呈现一组相关文件、图表或任务。',
      parameters: {
        type: 'object',
        properties: {
          items: {
            type: 'array',
            description: '要展示的产物列表，每项是产物 id 或 workspace 相对路径，最多 50 项',
            items: { type: 'string' },
          },
          title: { type: 'string', description: '集合标题，默认「产物集合」' },
          float: { type: 'boolean', description: '是否以悬浮窗形式展示（默认内联卡片）' },
        },
        required: ['items'],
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
      name: 'close_ui',
      description: '关闭当前对话里的交互组件或悬浮窗（按 widget_id）。关闭悬浮窗后它会立即从页面移除，刷新也不会再出现。',
      parameters: {
        type: 'object',
        properties: {
          widget_id: { type: 'string', description: '要关闭的组件 id（也可写成 ui_id）' },
          ui_id: { type: 'string', description: 'widget_id 的别名' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'web_search',
      description: '联网搜索最新信息（新闻、版本、价格、文档、事实核查）。返回标题、链接、发布时间和摘要，结果需自行核对。' +
        '默认不带第三方 AI 摘要；需要时传 include_answer=true。需要读全文时再用 web_fetch 打开结果链接。',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: '搜索关键词，支持中英文，最多 400 字' },
          max_results: { type: 'number', description: '返回条数，1-10，默认 5' },
          site: { type: 'string', description: '可选：只搜索指定站点，如 github.com' },
          filetype: { type: 'string', description: '可选：文件类型，如 pdf、docx' },
          time_range: { type: 'string', enum: ['day', 'week', 'month', 'year'], description: '可选：时间范围' },
          topic: { type: 'string', enum: ['general', 'news', 'finance'], description: '可选：搜索主题，默认 general' },
          include_answer: { type: 'boolean', description: '是否附带第三方 AI 摘要，默认 false' },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'web_fetch',
      description: '抓取一个公网网页并提取纯文本正文（HTML/文本/JSON）。用于读取搜索结果全文、文档或页面内容；' +
        '自动拒绝 localhost、内网地址和非 http/https 链接，正文默认截断到 6000 字符。',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string', description: '要抓取的 http/https 链接' },
          max_chars: { type: 'number', description: '正文最大字符数，500-20000，默认 6000' },
        },
        required: ['url'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'shell',
      description: '在 workspace/ 下执行 shell 命令。需要用户在聊天框下方开启 Shell 开关；权限模式决定可执行范围：' +
        '只读（仅白名单读命令）、工作区内修改（命令在 workspace 运行）、完全控制（任意命令，每次需用户弹窗确认）。' +
        '不要在只读模式尝试写入；失败时按返回提示调整，不要反复尝试同一命令。',
      parameters: {
        type: 'object',
        properties: {
          command: { type: 'string', description: '要执行的命令，例如 ls -la 或 git status' },
          timeout_ms: { type: 'number', description: '超时毫秒数，默认 30000，最大 120000' },
          cwd: { type: 'string', description: '可选：workspace/ 内的相对工作目录' },
        },
        required: ['command'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'ext_list',
      description: '列出已安装的扩展（插件）及其启用状态与 UI 注入位置。编写或管理扩展前先调用。',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'ext_write',
      description: '创建或更新一个扩展：写入 manifest.json 和入口/页面文件。入口是 ESM 模块，需导出 activate(ctx)；' +
        'ctx.hooks.on(name, fn) 订阅观察性钩子，ctx.hooks.emit(name, payload) 触发自定义钩子，ctx.store 持久化少量数据。' +
        'manifest.ui 可声明注入槽位（topbar.actions / sidebar.tools / chat.belowComposer），page 指向扩展内 HTML 文件，' +
        '扩展页面以 iframe 沙箱运行。创建后如 enabled=true 会立即加载。',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'string', description: '扩展 id，仅字母数字点下划线短横线，例如 word-count' },
          name: { type: 'string', description: '显示名称' },
          description: { type: 'string', description: '扩展用途说明' },
          version: { type: 'string', description: '版本号，默认 1.0.0' },
          enabled: { type: 'boolean', description: '写入后是否立即启用，默认 false' },
          manifest: {
            type: 'object',
            description: '可选的完整 manifest 片段（ui 数组等），会与上面的字段合并；ui 项格式 {slot, title, page, height}',
          },
          files: {
            type: 'array',
            description: '扩展文件列表，path 为扩展目录内相对路径（如 index.js、ui/panel.html）',
            items: {
              type: 'object',
              properties: {
                path: { type: 'string' },
                content: { type: 'string' },
              },
              required: ['path', 'content'],
            },
          },
        },
        required: ['id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'ext_manage',
      description: '管理扩展：enable/disable 启停，delete 删除，export 导出 zip 到 workspace/extensions/，' +
        'install 从 workspace 内的 zip 安装（zip 需含 manifest.json）。',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['enable', 'disable', 'delete', 'export', 'install'] },
          id: { type: 'string', description: '扩展 id（install 时可省略，以 zip 内 manifest 为准）' },
          zip_path: { type: 'string', description: 'install 时必填：workspace 内 zip 相对路径' },
        },
        required: ['action'],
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
  {
    type: 'function',
    function: {
      name: 'log',
      description: '全局日志：写入 / 读取 / 清空跨会话共享的日志。写入后其它对话、widget、扩展和前端都能读到，适合记录运行过程、跨组件调试信息或给其他调用方留交接说明。',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['write', 'read', 'clear'], description: 'write（默认）写入；read 读取；clear 清空全部日志' },
          message: { type: 'string', description: '日志正文（action=write 时必填）' },
          level: { type: 'string', enum: ['debug', 'info', 'warn', 'error'], description: 'write：日志级别，默认 info；read：只保留该级别' },
          source: { type: 'string', description: '来源标记，例如 agent、widget:xxx、扩展 id；默认 ai。read 时按包含匹配过滤' },
          data: { description: '可选附加数据，任意 JSON（对象 / 数组 / 字符串）' },
          limit: { type: 'number', description: 'read：最多返回多少条，默认 50，最大 500' },
          since: { type: 'string', description: 'read：只返回该 ISO 时间之后的日志' },
          order: { type: 'string', enum: ['desc', 'asc'], description: 'read：排序，默认 desc（最新在前）' },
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

async function execMathScript(args, ctx) {
  let source = String(args?.code || '').trim();
  let fileName = '';
  let filePath = '';
  if (!source) {
    const rel = String(args?.file || '').trim();
    if (!rel) return '请提供 code 或 file（.math 脚本）';
    if (!/\.math$/i.test(rel)) return `file 需要是 .math 文件：${rel}`;
    try {
      const p = workspace.safePath(rel);
      const st = fs.statSync(p);
      if (!st.isFile()) return `不是文件：${rel}`;
      if (st.size > 256 * 1024) return `脚本不能超过 256KB：${rel}`;
      source = fs.readFileSync(p, 'utf8');
      fileName = rel;
      filePath = p;
    } catch (e) {
      return `读取脚本失败：${e?.message || e}`;
    }
  }

  let res;
  try {
    const timeoutSec = Number(args?.timeout);
    const timeoutMs = Number.isFinite(timeoutSec) && timeoutSec > 0 ? timeoutSec * 1000 : undefined;
    res = runMathScript(source, { timeoutMs, filename: filePath || '<math>' });
  } catch (e) {
    return `Math 脚本执行失败：${e?.message || e}`;
  }

  let suffix = '';
  if (args?.render === true) {
    if (res.lastTex) {
      const displayTex = `\\[${res.lastTex}\\]`;
      const rendered = await renderLatex(displayTex);
      if (rendered.kind === 'svg') {
        const item = publishMath(ctx, { tex: displayTex, title: `Math · ${res.lastLabel}`, svg: rendered.svg });
        suffix = `\n最后一个结果已显示（math_id=${item.id}）。不要重复渲染。`;
      } else if (rendered.kind === 'unavailable') {
        suffix = '\n本地 TeX 引擎不可用，可直接使用上面的结果。';
      } else {
        suffix = '\nLaTeX 渲染失败，可直接使用上面的结果。';
      }
    } else {
      suffix = '\n脚本没有符号结果，未渲染。';
    }
  } else {
    suffix = '\n（render=false：只求解，未画图）';
  }

  return `${fileName ? `脚本：${fileName}\n` : ''}${res.output}${suffix}`;
}

const MATH_CONSOLE_JS = `(function () {
  var data = (window.__ORE__ && window.__ORE__.data && window.__ORE__.data.mathConsole) || {};
  var sid = data.sessionId;
  var out = document.getElementById('mc-out');
  var input = document.getElementById('mc-in');
  var status = document.getElementById('mc-status');
  if (!sid || !out || !input) return;
  function entry(item) {
    var div = document.createElement('div');
    div.style.cssText = 'margin:0 0 8px';
    var prompt = document.createElement('div');
    prompt.style.cssText = 'color:#8b93a7;font-size:12px;white-space:pre-wrap';
    prompt.textContent = '> ' + item.code;
    div.appendChild(prompt);
    var body = document.createElement('pre');
    body.style.cssText = 'margin:2px 0 0;white-space:pre-wrap;font:inherit;color:' + (item.error ? '#f87171' : '#e5e7eb');
    body.textContent = item.error ? ('错误：' + item.error) : (item.output || '(无输出)');
    div.appendChild(body);
    out.appendChild(div);
    out.scrollTop = out.scrollHeight;
  }
  (data.history || []).forEach(entry);
  function run() {
    var code = input.value.trim();
    if (!code) return;
    status.textContent = '运行中…';
    input.value = '';
    entry({ code: code, output: '…' });
    fetch('/api/math/session/' + encodeURIComponent(sid) + '/eval', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: code })
    }).then(function (r) {
      return r.json().then(function (j) { return { ok: r.ok, j: j }; });
    }).then(function (res) {
      var j = res.j || {};
      var body = out.lastChild && out.lastChild.lastChild;
      if (!res.ok || j.error) {
        if (body) body.textContent = '错误：' + (j.error || '执行失败');
        status.textContent = '';
        return;
      }
      if (body) body.textContent = j.output || '(无输出)';
      var vars = j.variables || {};
      var keys = Object.keys(vars);
      status.textContent = keys.length ? ('变量：' + keys.map(function (k) { return k + '=' + vars[k]; }).join(', ')) : '';
    }).catch(function (e) {
      var body = out.lastChild && out.lastChild.lastChild;
      if (body) body.textContent = '错误：' + e;
      status.textContent = '';
    });
  }
  document.getElementById('mc-run').onclick = run;
  input.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) run();
  });
  document.getElementById('mc-reset').onclick = function () {
    fetch('/api/math/session/' + encodeURIComponent(sid) + '/reset', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}'
    }).then(function (r) { return r.json(); }).then(function () {
      out.innerHTML = '';
      status.textContent = '已清空变量';
      input.focus();
    }).catch(function (e) { status.textContent = '重置失败：' + e; });
  };
  input.focus();
})();`;

const MATH_CONSOLE_HTML = `<div style="padding:10px;border-radius:10px;background:var(--ore-surface,#15181d);border:1px solid var(--ore-border,#2a2f3a);font-family:ui-monospace,Menlo,monospace;font-size:13px">
  <div id="mc-out" style="max-height:260px;overflow:auto;padding:4px 2px;color:#e5e7eb"></div>
  <textarea id="mc-in" rows="3" spellcheck="false" placeholder="输入 .math 代码，Ctrl+Enter 运行"
    style="width:100%;box-sizing:border-box;margin-top:6px;padding:8px;border-radius:8px;border:1px solid var(--ore-border,#2a2f3a);background:var(--ore-bg,#0f1115);color:inherit;font:inherit;resize:vertical"></textarea>
  <div style="display:flex;align-items:center;gap:8px;margin-top:8px">
    <button id="mc-run" style="padding:4px 12px;border-radius:6px;border:1px solid var(--ore-border,#2a2f3a);background:transparent;color:inherit;cursor:pointer;font:inherit">运行</button>
    <button id="mc-reset" style="padding:4px 12px;border-radius:6px;border:1px solid var(--ore-border,#2a2f3a);background:transparent;color:inherit;cursor:pointer;font:inherit">清空变量</button>
    <span id="mc-status" style="font-size:12px;color:var(--ore-muted,#8b93a7)"></span>
  </div>
</div>`;

async function presentMathConsole(session, ctx, titleOverride) {
  const title = String(titleOverride || session.title || '.math 交互区').slice(0, 80);
  const data = {
    mathConsole: { sessionId: session.id, history: (session.history || []).slice(-80) },
  };
  const existing = session.widgetId ? widgets.getWidget(session.widgetId) : null;
  const sameConversation = existing &&
    String(existing.conversationId || '') === String(ctx?.conversationId || '');
  let w;
  if (existing && sameConversation) {
    w = widgets.patchWidget(existing.id, { title, data, collapsed: false });
  } else {
    w = widgets.createWidget({
      conversationId: ctx?.conversationId,
      title,
      template: 'custom',
      html: MATH_CONSOLE_HTML,
      js: MATH_CONSOLE_JS,
      data,
    });
  }
  if (!w) throw new Error('交互区展示失败：无法创建界面');
  session.widgetId = w.id;
  const pub = widgets.publicWidget(w);
  if (pub.placement === 'float') ctx?.send?.({ type: 'window', widget: pub });
  else if (!existing) {
    ctx?.uiWidgets?.push(pub);
    ctx?.send?.({ type: 'ui', widget: pub });
  } else {
    ctx?.send?.({ type: 'ui', widget: pub });
  }
  return pub;
}

async function execMathConsole(args, ctx) {
  const action = String(args?.action || 'open').toLowerCase();
  const id = String(args?.session_id || '').trim();

  if (action === 'list') {
    const list = listMathSessions(ctx?.conversationId || '');
    if (!list.length) return '当前会话还没有 .math 交互区；用 action=open 开启。';
    return list.map((s) => `- ${s.id}「${s.title}」变量 ${Object.keys(s.variables || {}).length} 个，记录 ${(s.history || []).length} 条`).join('\n');
  }

  if (action === 'open') {
    const session = createMathSession({ conversationId: ctx?.conversationId, title: args?.title });
    const initial = String(args?.code || '').trim();
    let extra = '';
    if (initial) {
      try {
        const res = evalMathSession(session.id, initial);
        extra = `\n初始代码执行结果：\n${res.output}`;
      } catch (e) {
        extra = `\n初始代码执行失败：${e?.message || e}`;
      }
    }
    const pub = await presentMathConsole(session, ctx, args?.title);
    return `已开启 .math 交互区 session_id=${session.id} （widget_id=${pub.id}）。` +
      '在面板里可反复输入并运行代码，变量、函数与 import 会一直保留；' +
      '也可再次调用 math_console（action=eval, session_id, code）继续执行。' + extra;
  }

  if (action === 'eval') {
    if (!id) return 'action=eval 需要 session_id';
    if (!String(args?.code || '').trim()) return 'action=eval 需要 code';
    let res;
    try {
      res = evalMathSession(id, args?.code);
    } catch (e) {
      return `执行失败：${e?.message || e}`;
    }
    const session = getMathSession(id);
    if (args?.show !== false && session) {
      try { await presentMathConsole(session, ctx, args?.title); } catch (e) { /* 面板刷新失败不影响结果 */ }
    }
    return `session_id=${id} 执行结果：\n${res.output}`;
  }

  if (action === 'reset') {
    if (!id) return 'action=reset 需要 session_id';
    const session = resetMathSession(getMathSession(id));
    if (!session) return `交互区不存在：${id}`;
    if (args?.show !== false) {
      try { await presentMathConsole(session, ctx, args?.title); } catch (e) { /* ignore */ }
    }
    return `已清空交互区 ${id} 的变量与函数。`;
  }

  if (action === 'close') {
    if (!id) return 'action=close 需要 session_id';
    const session = getMathSession(id);
    deleteMathSession(id);
    if (session?.widgetId) {
      try { widgets.closeWidget(session.widgetId); } catch (e) { /* ignore */ }
    }
    return `已关闭交互区 ${id}。`;
  }

  return `未知 action：${action}（可用 open / eval / reset / close / list）`;
}

async function execMathSymbolic(args, ctx) {
  let res;
  try {
    res = symbolicCompute(args);
  } catch (e) {
    return `符号计算失败：${e?.message || e}`;
  }
  const displayTex = `\\[${res.tex}\\]`;
  let suffix = '';
  if (args?.render === false) {
    suffix = '\n（render=false：仅求解，未画图）';
  } else {
    const rendered = await renderLatex(displayTex);
    if (rendered.kind === 'svg') {
      const item = publishMath(ctx, { tex: displayTex, title: `符号计算 · ${res.label}`, svg: rendered.svg });
      suffix = `\n已显示在对话中（math_id=${item.id}）。不要重复渲染。`;
    } else if (rendered.kind === 'unavailable') {
      suffix = '\n本地 TeX 引擎不可用，可直接使用上面的 LaTeX。';
    } else {
      suffix = '\nLaTeX 渲染失败，可直接使用上面的 LaTeX。';
    }
  }
  return `${res.label}结果：${res.result}\nLaTeX：${res.tex}${res.note ? `\n说明：${res.note}` : ''}${suffix}`;
}

async function execLatexRender(args, ctx) {
  const tex = normalizeTex(args?.latex);
  if (!tex) return 'LaTeX 源码不能为空';
  const res = await renderLatex(tex);
  const fixNote = res.notes?.length
    ? `已自动修正 PGFPlots 表达式：${res.notes.join('、')}。\n提示：\\addplot 花括号内是 pgfmath 语法，函数不要带反斜杠（ln/exp/sin 等），幂用 ^ 而不是 **。\n`
    : '';
  if (res.kind === 'unavailable') {
    return `${fixNote}未能本地编译：${res.reason}\n请改用 Markdown 的 $$...$$ 直接输出公式（前端会用 KaTeX 渲染）。`;
  }
  if (res.kind !== 'svg') {
    return `${fixNote}LaTeX 编译失败：${res.error || '未知错误'}\n${(res.log || '').slice(-2500)}`;
  }
  const item = publishMath(ctx, { tex, title: args?.title, svg: res.svg });
  return `${fixNote}已本地编译并显示在对话中（math_id=${item.id}，标题「${item.title}」）。不要重复渲染同一内容。`;
}

async function execMathPlot(args, ctx) {
  const raw = String(args?.expression || '').trim();
  if (!raw) return '函数表达式不能为空';
  let expr = raw
    .replace(/\\(sin|cos|tan|asin|acos|atan|ln|log|exp|sqrt|abs|pi)\b/g, '$1')
    // pgfmath 没有 log，自然对数要写成 ln
    .replace(/\blog\s*\(/g, 'ln(')
    // 兼容省略乘号：2x、2sin(x)、x(x+1)、(x+1)(x-1)
    .replace(/(\d)\s*(?=x\b|pi\b|sin\b|cos\b|tan\b|sinh\b|cosh\b|tanh\b|sqrt\b|exp\b|ln\b|abs\b|log10\b|log2\b)/g, '$1*')
    .replace(/\)\s*(?=x\b|pi\b|sin\b|cos\b|tan\b|sqrt\b|exp\b|ln\b|abs\b|log10\b|log2\b|\()/g, ')*')
    .replace(/\bx\s*(?=\()/g, 'x*');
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
  // 有理函数在极点附近会产生超大坐标，直接编译会报 Dimension too large
  const yAbs = Math.max(
    100,
    Math.abs(num(args?.ymin, 0)) * 10,
    Math.abs(num(args?.ymax, 0)) * 10,
  );
  opts.push(`restrict y to domain=${-Math.min(yAbs, 1e6)}:${Math.min(yAbs, 1e6)}`);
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
  let placement = args?.placement === 'float' ? 'float' : (args?.placement === 'inline' ? 'inline' : undefined);
  const float = args?.float && typeof args.float === 'object' ? args.float : undefined;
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
  if (placement !== undefined) patch.placement = placement;
  if (float !== undefined && widgetId) patch.float = float;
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
      placement: placement || 'inline',
      float,
    });
  }

  // 重新渲染视为一次新的尝试，清除上一次的脚本错误状态
  if (w && w.status === 'error') w = widgets.setStatus(w.id, 'active') || w;

  const pub = widgets.publicWidget(w);
  if (pub.placement === 'float') {
    // 悬浮窗跨消息常驻，由页面悬浮层渲染，不挂到当前消息上
    ctx?.send?.({ type: 'window', widget: pub });
  } else {
    ctx?.uiWidgets?.push(pub);
    ctx?.send?.({ type: 'ui', widget: pub });
  }

  const where = loadedFiles.length ? `，来源文件 ${loadedFiles.join('、')}` : '';
  if (w.mode !== 'blocking') {
    return `界面已展示给用户（widget_id=${w.id}，标题「${w.title}」，版本 ${w.version}${where}）。` +
      '这是非阻塞界面，用户的操作会作为回调在之后的对话中交给你；你无需等待，可以先继续回答。' +
      '之后可用 list_ui 找到它，再用 render_ui 传 widget_id 修改。';
  }

  const res = await (ctx?.waitForUi ? ctx.waitForUi(w.id, { timeoutMs: 10 * 60 * 1000 }) : { timeout: true });
  const pushUpdate = () => {
    const fresh = widgets.publicWidget(widgets.getWidget(w.id));
    if (fresh?.placement === 'float') {
      ctx?.send?.({ type: 'window', widget: fresh });
      return;
    }
    if (ctx?.uiWidgets && fresh) {
      const idx = ctx.uiWidgets.findIndex((x) => x.id === w.id);
      if (idx >= 0) ctx.uiWidgets[idx] = fresh;
    }
    ctx?.send?.({ type: 'ui_update', widget: fresh });
  };
  if (res?.aborted) return '用户已断开连接，界面等待被取消。';
  if (res?.action === '__script_error') {
    const info = res.payload || {};
    return `工具 render_ui 执行失败：界面脚本渲染失败（widget_id=${w.id}）：${info.message || '未知错误'}\n` +
      `${info.stack ? `\n${String(info.stack).slice(0, 3000)}\n` : ''}` +
      '请检查 data 字段是否可能缺失，先用 Array.isArray(x) ? x : [] 兜底，再调用 render_ui 传同一个 widget_id 修复；不要输出无法执行的代码。';
  }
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
  const list = widgets.listWidgets(ctx?.conversationId).filter((w) => w.status !== 'closed').slice(-limit);
  if (!list.length) return '本会话还没有通过 render_ui 创建的组件。';
  return list.map((w) => {
    const cbs = (Array.isArray(w.callbacks) ? w.callbacks : []).slice(-3);
    const cbText = cbs.length
      ? '；最近回调：' + cbs.map((c) => `${c.action}${c.delivered ? '(已交付)' : '(待交付)'}`).join('、')
      : '';
    return `- widget_id=${w.id} 标题「${w.title}」${w.placement === 'float' ? '（悬浮窗）' : ''}模板=${w.template} 模式=${w.mode} 状态=${w.status} 版本=${w.version} 更新=${w.updatedAt}${cbText}`;
  }).join('\n') + '\n需要修改或再次展示时，用 render_ui 并传对应的 widget_id。';
}

function collectArtifacts(conversationId) {
  const conv = conversationId ? store.getConversation(conversationId) : null;
  const map = new Map();
  for (const m of conv?.messages || []) {
    for (const a of m.math || []) {
      if (a?.id) map.set(a.id, { id: a.id, kind: 'latex', title: a.title || 'LaTeX', at: a.createdAt, status: 'ready' });
    }
    for (const s of m.svgs || []) {
      if (s?.id) map.set(s.id, { id: s.id, kind: 'svg', title: 'SVG 图形', at: s.createdAt, size: String(s.svg || '').length });
    }
    for (const w of m.ui || []) {
      if (w?.id) map.set(w.id, { id: w.id, kind: 'ui', title: w.title || '交互界面', at: w.updatedAt || w.createdAt, status: w.status || 'active' });
    }
    if (m.ask?.id) {
      map.set(m.ask.id, {
        id: m.ask.id, kind: 'ask', title: m.ask.question || '提问', at: m.createdAt,
        status: m.ask.answered ? 'answered' : (m.ask.timedOut ? 'timeout' : 'pending'),
      });
    }
    (m.attachments || []).forEach((a, ai) => {
      const id = a?.id || `${m.id || 'msg'}-att-${ai}`;
      map.set(id, {
        id,
        kind: 'file',
        title: a?.name || a?.file || '文件',
        at: m.createdAt,
        status: a?.type || 'file',
        size: Number(a?.size) || 0,
      });
    });
  }
  for (const w of widgets.listWidgets(conversationId)) {
    if (w.status === 'closed' || map.has(w.id)) continue;
    map.set(w.id, {
      id: w.id, kind: 'ui', title: w.title || '交互界面', at: w.updatedAt || w.createdAt,
      status: w.placement === 'float' ? `float/${w.status || 'active'}` : (w.status || 'active'),
    });
  }
  for (const j of jobs.listJobs(conversationId, 100)) {
    map.set(j.id, { id: j.id, kind: 'job', title: String(j.code || '').split('\n')[0].slice(0, 60), at: j.startedAt, status: j.status });
  }
  return [...map.values()];
}

/** 根据 LaTeX 源码判断产物细分类型，便于前端筛选与扩展 */
function mathArtifactKind(tex) {
  const t = String(tex || '');
  if (/\\begin\s*\{tikzpicture\}/.test(t)) {
    return /\\begin\s*\{axis\}/.test(t) ? 'plot' : 'tikz';
  }
  if (/\\begin\s*\{neuralnetwork\}/.test(t)) return 'tikz';
  return 'formula';
}

/** 消息附件 → 统一产物对象；兼容旧消息没有 id 时合成的 msg-att-N */
function fileArtifact(a, msg, index) {
  const file = String(a?.file || '');
  const id = String(a?.id || `${msg?.id || 'msg'}-att-${index}`);
  const name = String(a?.name || file || '文件');
  const mime = String(a?.type || '');
  const url = String(a?.url || a?.path || (file ? `/uploads/${file}` : ''));
  const workspacePath = String(a?.workspacePath || (file ? `upload/${file}` : ''));
  let expiresAt = String(a?.expiresAt || '');
  if (!expiresAt && file) {
    try {
      const st = fs.statSync(path.join(PATHS.uploads, path.basename(file)));
      expiresAt = new Date(st.mtimeMs + UPLOAD_TTL_MS).toISOString();
    } catch { /* 文件可能已过期 */ }
  }
  const isImage = /^image\//i.test(mime) || /\.(png|jpe?g|gif|webp|avif|bmp)$/i.test(name);
  const size = Number(a?.size) || 0;
  return {
    id,
    kind: 'file',
    type: mime || 'file',
    title: name,
    at: msg?.createdAt,
    status: 'ready',
    preview: isImage && url ? { mime: mime || 'image', url } : null,
    source: { url, name, mime, size, file, workspacePath, expiresAt },
    meta: {
      size,
      mime,
      ext: (name.split('.').pop() || '').toLowerCase(),
      file,
      workspacePath,
      expiresAt,
      downloadName: name,
    },
  };
}

/** 供「产物面板」使用的结构化列表：统一成可扩展的 JSON 结构，含预览与源码 */
export function listArtifactsForUI(conversationId) {
  const conv = conversationId ? store.getConversation(conversationId) : null;
  const out = [];
  const seen = new Set();
  for (const m of conv?.messages || []) {
    for (const a of m.math || []) {
      if (!a?.id || seen.has(a.id)) continue;
      seen.add(a.id);
      out.push({
        id: a.id,
        kind: mathArtifactKind(a.tex),
        type: 'latex',
        title: a.title || 'LaTeX 图形',
        at: a.createdAt || m.createdAt,
        status: a.svg ? 'ready' : 'source',
        preview: a.svg ? { mime: 'image/svg+xml', svg: a.svg } : null,
        source: { tex: a.tex || '' },
        meta: { size: String(a.svg || '').length },
      });
    }
    for (const s of m.svgs || []) {
      if (!s?.id || seen.has(s.id)) continue;
      seen.add(s.id);
      out.push({
        id: s.id,
        kind: 'svg',
        type: 'svg',
        title: s.title || 'SVG 图形',
        at: s.createdAt || m.createdAt,
        status: 'ready',
        preview: { mime: 'image/svg+xml', svg: s.svg || '' },
        source: { svg: s.svg || '' },
        meta: { size: String(s.svg || '').length },
      });
    }
    // 用户上传的任意文件（图片 / zip / pdf / 表格…）
    (m.attachments || []).forEach((a, ai) => {
      const fa = fileArtifact(a, m, ai);
      if (seen.has(fa.id)) return;
      seen.add(fa.id);
      out.push(fa);
    });
  }
  for (const w of widgets.listWidgets(conversationId)) {
    if (w.status === 'closed' || seen.has(w.id)) continue;
    seen.add(w.id);
    out.push({
      id: w.id,
      kind: 'ui',
      type: 'widget',
      title: w.title || '交互界面',
      at: w.updatedAt || w.createdAt,
      status: w.placement === 'float' ? `float/${w.status || 'active'}` : (w.status || 'active'),
      preview: null,
      source: null,
      meta: {
        placement: w.placement, mode: w.mode, template: w.template,
        version: w.version, float: w.float || null,
      },
    });
  }
  for (const j of jobs.listJobs(conversationId, 100)) {
    if (seen.has(j.id)) continue;
    seen.add(j.id);
    out.push({
      id: j.id,
      kind: 'job',
      type: 'job',
      title: String(j.code || '').split('\n')[0].slice(0, 60) || '后台任务',
      at: j.startedAt,
      status: j.status,
      preview: null,
      source: { code: j.code || '' },
      meta: { ms: j.ms, exitCode: j.exitCode },
    });
  }
  return out.sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')));
}

function findArtifact(conversationId, id) {
  if (!id) return null;
  if (String(id).startsWith('job_')) {
    const job = jobs.getJob(id);
    return job ? { kind: 'job', data: job } : null;
  }
  const conv = conversationId ? store.getConversation(conversationId) : null;
  for (const m of conv?.messages || []) {
    const atts = m.attachments || [];
    for (let ai = 0; ai < atts.length; ai += 1) {
      const fa = fileArtifact(atts[ai], m, ai);
      if (fa.id === id || fa.source.file === id || fa.source.workspacePath === id) {
        return { kind: 'file', data: fa };
      }
    }
    if (String(id).startsWith('math_')) {
      const hit = (m.math || []).find((a) => a.id === id);
      if (hit) return { kind: 'latex', data: hit };
    } else if (String(id).startsWith('svg_')) {
      const hit = (m.svgs || []).find((a) => a.id === id);
      if (hit) return { kind: 'svg', data: hit };
    } else if (String(id).startsWith('ask_')) {
      if (m.ask?.id === id) return { kind: 'ask', data: m.ask };
    } else {
      const hit = (m.ui || []).find((a) => a.id === id);
      if (hit) return { kind: 'ui', data: hit };
    }
  }
  const w = widgets.getWidget(id);
  return w ? { kind: 'ui', data: widgets.publicWidget(w) } : null;
}

/** 「仅读取」权限下阻止会修改 workspace 的工具 */
function readonlyWriteBlock(toolName) {
  const s = getSettings();
  if (s.SHELL_PERMISSION === 'readonly') {
    return `当前是「仅读取」权限：${toolName} 会修改 workspace，已阻止。请在聊天框下方切换为「工作区内修改」或「完全控制」。`;
  }
  return '';
}

const FILE_MIME = {
  svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
  gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', bmp: 'image/bmp',
  pdf: 'application/pdf', json: 'application/json', md: 'text/markdown', markdown: 'text/markdown',
  txt: 'text/plain', log: 'text/plain', csv: 'text/csv', html: 'text/html', htm: 'text/html',
  js: 'text/javascript', mjs: 'text/javascript', ts: 'text/typescript', jsx: 'text/jsx', tsx: 'text/tsx',
  css: 'text/css', xml: 'application/xml', yml: 'text/yaml', yaml: 'text/yaml',
  py: 'text/x-python', sh: 'text/x-sh', tex: 'text/x-tex', zip: 'application/zip',
};

/** 把「产物 id / workspace 相对路径 / file:路径」解析成统一的产物对象 */
function resolveArtifactRef(rawId, conversationId) {
  const key = String(rawId || '').trim();
  if (!key) return null;
  const found = listArtifactsForUI(conversationId).find((x) => x.id === key);
  if (found) return found;
  const rel = key.replace(/^file:/, '').replace(/^workspace\//, '');
  try {
    const abs = workspace.safePath(rel);
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) return null;
    const st = fs.statSync(abs);
    const name = path.basename(abs);
    const ext = (name.split('.').pop() || '').toLowerCase();
    const mime = FILE_MIME[ext] || 'application/octet-stream';
    const url = `/api/workspace/raw?path=${encodeURIComponent(rel)}`;
    const svg = ext === 'svg' && st.size < 2 * 1024 * 1024 ? fs.readFileSync(abs, 'utf8') : '';
    const isImage = /^(png|jpe?g|gif|webp|avif|bmp|svg)$/.test(ext);
    return {
      id: `file:${rel}`,
      kind: 'file',
      type: mime,
      title: name,
      status: 'ready',
      preview: svg ? { mime: 'image/svg+xml', svg } : (isImage ? { mime, url } : null),
      source: { url, name, mime, size: st.size, file: rel },
      meta: { size: st.size, mime, ext, file: rel, downloadName: name, path: rel },
    };
  } catch {
    return null;
  }
}

const ARTIFACT_KIND_LABEL = { formula: '公式', tikz: 'TikZ', plot: '函数图', svg: 'SVG', ui: '交互界面', job: '后台任务', file: '文件' };

function escHtml(s) {
  return String(s == null ? '' : s).replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
}

/** 产物 → 集合卡片里一项的展示数据 */
function artifactEntry(a) {
  const kindLabel = ARTIFACT_KIND_LABEL[a.kind] || a.kind;
  return {
    id: a.id,
    kind: a.kind,
    kindLabel,
    title: a.title || kindLabel,
    svg: a.preview?.svg || '',
    url: a.preview?.url || a.source?.url || '',
    path: a.meta?.path || a.source?.file || '',
    mime: a.preview?.mime || a.meta?.mime || '',
    size: a.meta?.size || a.source?.size || 0,
    ext: a.meta?.ext || '',
    name: a.source?.name || a.title || '',
    tex: a.source?.tex || '',
    svgSource: a.source?.svg || '',
    code: a.source?.code || '',
  };
}

/** 产物卡片：把已有产物以自定义 widget 形式展示，带预览/下载/复制/发送到编辑器 */
async function execShowArtifact(args, ctx) {
  const id = String(args?.id || '').trim();
  if (!id) return '请提供产物 id（如 math_xxx / svg_xxx）、workspace 相对路径或 file:路径';
  const a = resolveArtifactRef(id, ctx?.conversationId);
  if (!a) return `未找到产物：${id}。可先调用 list_artifacts 查看产物 id，也可直接传 workspace 相对路径（如 notes/report.md）。`;
  const kindLabel = ARTIFACT_KIND_LABEL[a.kind] || a.kind;
  const title = escHtml(a.title || kindLabel);
  const payload = {
    id: a.id,
    kind: a.kind,
    kindLabel,
    title: a.title || '',
    svg: a.preview?.svg || '',
    url: a.preview?.url || a.source?.url || '',
    path: a.meta?.path || a.source?.file || '',
    mime: a.preview?.mime || a.meta?.mime || '',
    size: a.meta?.size || a.source?.size || 0,
    ext: a.meta?.ext || '',
    name: a.source?.name || a.title || '',
    tex: a.source?.tex || '',
    svgSource: a.source?.svg || '',
    code: a.source?.code || '',
  };
  const html = `<div class="ac-card">
  <div class="ac-head">
    <span class="ac-kind">${kindLabel}</span>
    <span class="ac-title">${title}</span>
    <span class="ac-id">#${a.id}</span>
  </div>
  <div class="ac-preview" id="ac-preview"></div>
  <div class="ac-actions">
    ${(a.preview?.url || a.source?.url || a.preview?.svg || a.source?.tex || a.source?.code) ? '<button class="ac-btn ac-view">查看</button>' : ''}
    <button class="ac-btn" id="ac-dl">下载</button>
    <button class="ac-btn" id="ac-copy">复制源码</button>
    ${a.source?.tex ? '<button class="ac-btn ac-primary" id="ac-edit">发送到编辑器</button>' : ''}
  </div>
</div>`;
  const js = `(function () {
  var a = (window.__ORE__ && window.__ORE__.data && window.__ORE__.data.artifact) || {};
  var box = document.getElementById('ac-preview');
  function zoom(img) {
    img.onclick = function () {
      var ov = document.createElement('div');
      ov.className = 'ac-full';
      var big = img.cloneNode();
      big.onclick = function (e) { e.stopPropagation(); };
      ov.appendChild(big);
      ov.onclick = function () { ov.remove(); };
      document.body.appendChild(ov);
    };
  }
  if (a.svg) {
    var img = document.createElement('img');
    img.className = 'ac-img';
    img.alt = a.title || '产物';
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(a.svg);
    zoom(img);
    box.appendChild(img);
  } else if (a.url && /^image\\//i.test(a.mime || '')) {
    var photo = document.createElement('img');
    photo.className = 'ac-img';
    photo.alt = a.title || '图片';
    photo.src = a.url;
    zoom(photo);
    box.appendChild(photo);
  } else if (a.url) {
    var size = a.size ? (a.size > 1048576 ? (a.size / 1048576).toFixed(1) + ' MB' : (a.size / 1024).toFixed(1) + ' KB') : '未知大小';
    box.innerHTML = '<div class="ac-file"><div class="ac-file-ext">' + (a.ext || 'FILE').toUpperCase() + '</div>' +
      '<div class="ac-file-name">' + (a.name || a.title || '文件') + '</div>' +
      '<div class="ac-file-meta">' + (a.mime || '未知类型') + ' · ' + size + '</div>' +
      '<button class="ac-btn ac-primary ac-view">查看文件</button></div>';
  } else {
    box.innerHTML = '<div class="ac-ph">' + (a.kind === 'job' ? '后台任务产物（无图形预览）' : '该产物没有图形预览') + '</div>';
  }
  function openView() {
    var p = null;
    if (a.path) p = { path: a.path, name: a.name, mime: a.mime };
    else if (a.url) p = { url: a.url, name: a.name, mime: a.mime };
    else if (a.svg) p = { content: a.svg, name: a.name || (a.title + '.svg'), mime: 'image/svg+xml' };
    else if (a.tex) p = { content: a.tex, name: a.name || (a.title + '.tex'), mime: 'text/x-tex' };
    else if (a.code) p = { content: a.code, name: a.name || (a.title + '.txt'), mime: 'text/plain' };
    if (!p) { ore.toast('没有可查看的内容', 'warn'); return; }
    ore.pageAction('openFile', p).then(function (r) {
      if (r && r.ok === false) ore.toast(r.error || '无法打开文件', 'error');
    });
  }
  var viewers = document.querySelectorAll('.ac-view');
  for (var i = 0; i < viewers.length; i += 1) viewers[i].onclick = openView;
  var dl = document.getElementById('ac-dl');
  if (dl) dl.onclick = function () {
    if (a.url) ore.pageAction('download', { url: a.url, filename: a.name || a.id });
    else if (a.svg) ore.download(a.id + '.svg', a.svg, 'image/svg+xml;charset=utf-8');
    else if (a.tex) ore.download(a.id + '.tex', a.tex, 'text/plain;charset=utf-8');
    else if (a.code) ore.download(a.id + '.txt', a.code, 'text/plain;charset=utf-8');
    else ore.toast('没有可下载的内容', 'warn');
  };
  var cp = document.getElementById('ac-copy');
  if (cp) cp.onclick = function () {
    var text = a.tex || a.svgSource || a.svg || a.code || a.url || '';
    if (!text) { ore.toast('没有可复制的源码', 'warn'); return; }
    ore.clipboard.write(text).then(function () { ore.toast('已复制', 'ok'); }, function () { ore.toast('复制失败', 'error'); });
  };
  var ed = document.getElementById('ac-edit');
  if (ed) ed.onclick = function () {
    ore.pageAction('openEditor', { source: a.tex }).then(function () { ore.toast('已发送到编辑器', 'ok'); });
  };
  ore.reportHeight();
})();`;
  const placement = args?.float ? 'float' : 'inline';
  const w = widgets.createWidget({
    conversationId: ctx?.conversationId,
    title: `产物 · ${a.title || kindLabel}`,
    mode: 'nonblocking',
    template: 'custom',
    html,
    js,
    data: { artifact: payload },
    placement,
  });
  const pub = widgets.publicWidget(w);
  if (placement === 'float') {
    ctx?.send?.({ type: 'window', widget: pub });
  } else {
    ctx?.uiWidgets?.push(pub);
    ctx?.send?.({ type: 'ui', widget: pub });
  }
  return `已展示产物卡片 ${a.id}（${kindLabel}「${a.title || ''}」）。用户可直接在卡片里放大查看、下载、复制源码或发送到编辑器。`;
}

/** 产物集合卡片：把多个产物汇总到一张卡片，每项可单独查看 / 下载 */
async function execShowArtifacts(args, ctx) {
  const raw = Array.isArray(args?.items) ? args.items : [];
  const ids = raw.map((it) => String(it?.id || it || '').trim()).filter(Boolean).slice(0, 50);
  if (!ids.length) return '请提供 items 数组，每项是产物 id 或 workspace 相对路径';
  const entries = [];
  const missing = [];
  for (const id of ids) {
    const a = resolveArtifactRef(id, ctx?.conversationId);
    if (a) entries.push(artifactEntry(a));
    else missing.push(id);
  }
  if (!entries.length) {
    return `未找到任何产物：${missing.join('、')}。可先用 list_artifacts 查看 id，或直接传 workspace 相对路径（如 notes/report.md）。`;
  }
  const title = escHtml(args?.title || '产物集合');
  const rows = entries.map((e, i) => {
    const size = e.size ? (e.size > 1048576 ? (e.size / 1048576).toFixed(1) + ' MB' : (e.size / 1024).toFixed(1) + ' KB') : '';
    const sub = [e.kindLabel, size, e.mime].filter(Boolean).map(escHtml).join(' · ');
    const badge = escHtml(String(e.ext || e.kindLabel).toUpperCase().slice(0, 5));
    const canView = Boolean(e.path || e.url || e.svg || e.tex || e.code);
    const canDl = Boolean(e.url || e.path || e.svg || e.tex || e.code);
    return `<div class="ac-row" data-i="${i}">
    <span class="ac-row-ext">${badge}</span>
    <div class="ac-row-main">
      <div class="ac-row-title">${escHtml(e.title)}</div>
      <div class="ac-row-sub">${sub}</div>
    </div>
    <div class="ac-row-actions">
      ${canView ? `<button class="ac-btn ac-view" data-i="${i}">查看</button>` : ''}
      ${canDl ? `<button class="ac-btn" data-act="dl" data-i="${i}">下载</button>` : ''}
    </div>
  </div>`;
  }).join('');
  const html = `<div class="ac-card ac-coll">
  <div class="ac-head">
    <span class="ac-kind">集合</span>
    <span class="ac-title">${title}</span>
    <span class="ac-id">${entries.length} 项</span>
  </div>
  <div class="ac-coll-list">${rows}</div>
</div>`;
  const js = `(function () {
  var data = (window.__ORE__ && window.__ORE__.data && window.__ORE__.data.artifact) || {};
  var items = data.items || [];
  function view(it) {
    var p = null;
    if (it.path) p = { path: it.path, name: it.name, mime: it.mime };
    else if (it.url) p = { url: it.url, name: it.name, mime: it.mime };
    else if (it.svg) p = { content: it.svg, name: it.name || ((it.title || 'artifact') + '.svg'), mime: 'image/svg+xml' };
    else if (it.tex) p = { content: it.tex, name: it.name || ((it.title || 'artifact') + '.tex'), mime: 'text/x-tex' };
    else if (it.code) p = { content: it.code, name: it.name || ((it.title || 'artifact') + '.txt'), mime: 'text/plain' };
    if (!p) { ore.toast('没有可查看的内容', 'warn'); return; }
    ore.pageAction('openFile', p).then(function (r) {
      if (r && r.ok === false) ore.toast(r.error || '无法打开文件', 'error');
    });
  }
  function download(it) {
    var url = it.url || (it.path ? '/api/workspace/raw?path=' + encodeURIComponent(it.path) : '');
    if (it.kind !== 'ui' && it.kind !== 'job' && url) {
      ore.pageAction('download', { url: url, filename: it.name || it.id });
      return;
    }
    if (it.svg) { ore.download(it.name || ((it.title || 'artifact') + '.svg'), it.svg, 'image/svg+xml;charset=utf-8'); return; }
    if (it.tex) { ore.download(it.name || ((it.title || 'artifact') + '.tex'), it.tex, 'text/plain;charset=utf-8'); return; }
    if (it.code) { ore.download(it.name || ((it.title || 'artifact') + '.txt'), it.code, 'text/plain;charset=utf-8'); return; }
    ore.toast('没有可下载的内容', 'warn');
  }
  var rows = document.querySelectorAll('.ac-row');
  for (var i = 0; i < rows.length; i += 1) {
    (function (row) {
      var idx = Number(row.getAttribute('data-i'));
      var it = items[idx];
      var v = row.querySelector('.ac-view');
      if (v) v.onclick = function () { view(it); };
      var d = row.querySelector('[data-act="dl"]');
      if (d) d.onclick = function () { download(it); };
    })(rows[i]);
  }
  ore.reportHeight();
})();`;
  const placement = args?.float ? 'float' : 'inline';
  const w = widgets.createWidget({
    conversationId: ctx?.conversationId,
    title: `产物集合 · ${args?.title || ''}`.trim(),
    mode: 'nonblocking',
    template: 'custom',
    html,
    js,
    data: { artifact: { title: args?.title || '产物集合', items: entries } },
    placement,
  });
  const pub = widgets.publicWidget(w);
  if (placement === 'float') ctx?.send?.({ type: 'window', widget: pub });
  else {
    ctx?.uiWidgets?.push(pub);
    ctx?.send?.({ type: 'ui', widget: pub });
  }
  const miss = missing.length ? `；未找到：${missing.join('、')}` : '';
  return `已展示产物集合卡片（${entries.length} 项：「${args?.title || '产物集合'}」）${miss}。用户可在卡片里逐项查看、下载。`;
}

const CHART_JS = `(function(){
  var root = window.__ORE__ || {};
  var cfg = (root.data && root.data.chart) || {};
  var canvas = document.getElementById('ore-chart');
  if (!canvas) return;
  if (!window.Chart) {
    var wrap = canvas.parentNode;
    if (wrap) wrap.innerHTML = '<div style="padding:16px;color:#e66">Chart.js 未加载</div>';
    return;
  }
  var css = getComputedStyle(document.documentElement);
  var text = (css.getPropertyValue('--ore-text') || '').trim() || '#e6e6e6';
  var grid = (css.getPropertyValue('--ore-border') || '').trim() || 'rgba(128,128,128,.25)';
  var palette = ['#4e79a7','#f28e2b','#e15759','#76b7b2','#59a14f','#edc948','#b07aa1','#ff9da7','#9c755f','#bab0ac'];
  var labels = (cfg.data && cfg.data.labels) || [];
  var datasets = ((cfg.data && cfg.data.datasets) || []).map(function(ds, i){
    var color = palette[i % palette.length];
    var out = Object.assign({}, ds);
    if (out.backgroundColor == null) {
      if (cfg.type === 'pie' || cfg.type === 'doughnut' || cfg.type === 'polarArea') {
        out.backgroundColor = labels.map(function(_, j){ return palette[j % palette.length]; });
      } else {
        out.backgroundColor = color;
      }
    }
    if (out.borderColor == null) out.borderColor = color;
    if (cfg.type === 'line' && out.tension == null) out.tension = 0.3;
    if (cfg.type === 'line' && out.fill == null) out.fill = false;
    return out;
  });
  var base = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: { legend: { labels: { color: text } } }
  };
  if (cfg.type !== 'pie' && cfg.type !== 'doughnut' && cfg.type !== 'polarArea') {
    base.scales = {
      x: { ticks: { color: text }, grid: { color: grid } },
      y: { ticks: { color: text }, grid: { color: grid } }
    };
  }
  var user = cfg.options || {};
  var options = Object.assign({}, base, user);
  options.plugins = Object.assign({}, base.plugins, user.plugins || {});
  if (user.scales !== undefined) options.scales = user.scales;
  var chart = new window.Chart(canvas, {
    type: cfg.type || 'bar',
    data: { labels: labels, datasets: datasets },
    options: options
  });
  window.__oreChart = chart;
  if (typeof ore !== 'undefined' && ore.onDestroy) {
    ore.onDestroy(function(){ try { chart.destroy(); } catch (e) {} });
  }
})();`;

function execChart(args, ctx) {
  const rel = String(args?.file || '').trim();
  let spec;
  if (rel) {
    const text = workspace.readWorkspaceText(rel);
    spec = chartFromFile(text, path.extname(rel), { type: args?.type });
  } else {
    if (args?.data == null) throw new Error('请提供 data 或 file');
    spec = normalizeChart(args.data, { type: args?.type });
  }
  const type = CHART_TYPES.includes(spec.type) ? spec.type : 'bar';
  const datasetCount = Array.isArray(spec.data?.datasets) ? spec.data.datasets.length : 0;
  if (!datasetCount) throw new Error('图表没有可展示的数据（datasets 为空），请检查 data / file');
  const height = Math.max(160, Math.min(800, Number(args?.height) || 320));
  const title = String(args?.title || spec.title || '图表').slice(0, 80);
  const placement = args?.placement === 'float' ? 'float' : 'inline';
  const w = widgets.createWidget({
    conversationId: ctx?.conversationId,
    title,
    template: 'custom',
    html: `<div style="position:relative;width:100%;height:${height}px"><canvas id="ore-chart"></canvas></div>`,
    js: CHART_JS,
    data: { chart: { type, title, data: spec.data, options: spec.options || {} } },
    placement,
    float: args?.float && typeof args.float === 'object' ? args.float : undefined,
  });
  const pub = widgets.publicWidget(w);
  if (placement === 'float') ctx?.send?.({ type: 'window', widget: pub });
  else {
    ctx?.uiWidgets?.push(pub);
    ctx?.send?.({ type: 'ui', widget: pub });
  }
  return `图表已展示（widget_id=${w.id}，类型 ${type}，${datasetCount} 个数据系列${rel ? `，来源文件 ${rel}` : ''}）。可用 list_ui 找到它；修改时用 render_ui 传 widget_id，或重新调用 chart。`;
}

const CANVAS_BOARD_JS = `(function () {
  var data = (window.__ORE__ && window.__ORE__.data && window.__ORE__.data.canvas) || {};
  var el = document.getElementById('cv-board');
  if (!el || !data.id || !window.ore || !ore.canvas) return;
  var ctx = el.getContext('2d');
  var last = data.updatedAt || '';
  var timer = null;
  function render(version) {
    var img = new Image();
    img.onload = function () {
      var wrap = el.parentNode;
      var avail = Math.max(120, (wrap ? wrap.clientWidth : data.width) - 20);
      var scale = Math.min(1, avail / data.width);
      var dpr = window.devicePixelRatio || 1;
      el.width = Math.round(data.width * dpr);
      el.height = Math.round(data.height * dpr);
      el.style.width = Math.round(data.width * scale) + 'px';
      el.style.height = Math.round(data.height * scale) + 'px';
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, data.width, data.height);
      ctx.drawImage(img, 0, 0, data.width, data.height);
      var size = document.getElementById('cv-size');
      if (size) size.textContent = data.width + '×' + data.height + ' · ' + (data.ops || 0) + ' 个操作';
    };
    img.src = ore.canvas.imageUrl(data.id, version || Date.now());
  }
  function check() {
    fetch('/api/canvas/' + encodeURIComponent(data.id), { cache: 'no-store' })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        var c = j && j.canvas;
        if (!c || c.updatedAt === last) return;
        last = c.updatedAt;
        data.updatedAt = c.updatedAt;
        data.ops = c.ops;
        render(c.updatedAt);
      })
      .catch(function () {});
  }
  var dl = document.getElementById('cv-dl');
  if (dl) {
    dl.onclick = function () {
      var a = document.createElement('a');
      a.href = ore.canvas.imageUrl(data.id, Date.now());
      a.download = data.id + '.png';
      a.click();
    };
  }
  render(data.updatedAt || Date.now());
  timer = setInterval(check, 1500);
  if (ore.onDestroy) ore.onDestroy(function () { clearInterval(timer); });
})();`;

/** 画布在其它会话被再次打开时，折叠旧会话里的画板 */
function collapseCanvasWidget(widget) {
  if (!widget) return;
  widgets.patchWidget(widget.id, { collapsed: true });
  const conversationId = String(widget.conversationId || '');
  if (!conversationId) return;
  const conversation = store.getConversation(conversationId);
  if (!conversation) return;
  let changed = false;
  const messages = conversation.messages.map((m) => {
    if (!Array.isArray(m.ui) || !m.ui.some((u) => u?.id === widget.id)) return m;
    changed = true;
    return { ...m, ui: m.ui.map((u) => (u?.id === widget.id ? { ...u, collapsed: true } : u)) };
  });
  if (changed) store.updateMessages(conversationId, () => messages);
}

async function presentCanvas(doc, ctx, titleOverride) {
  const title = String(titleOverride || `画布 ${doc.id}`).slice(0, 80);
  await canvas.renderCanvasPng(doc.id);
  const fresh = canvas.getCanvasDoc(doc.id) || doc;
  const html = `<div style="padding:10px;border-radius:10px;background:var(--ore-surface,#15181d);border:1px solid var(--ore-border,#2a2f3a)">
  <canvas id="cv-board" style="display:block;margin:0 auto;max-width:100%;border-radius:6px;background:#fff"></canvas>
  <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-top:8px;font-size:12px;color:var(--ore-muted,#8b93a7)">
    <span id="cv-size">${fresh.width}×${fresh.height}</span>
    <button id="cv-dl" style="padding:3px 10px;border-radius:6px;border:1px solid var(--ore-border,#2a2f3a);background:transparent;color:inherit;cursor:pointer;font:inherit">下载 PNG</button>
  </div>
</div>`;
  const data = { canvas: canvas.publicCanvas(fresh) };
  const existing = fresh.widgetId ? widgets.getWidget(fresh.widgetId) : null;
  const sameConversation = existing &&
    String(existing.conversationId || '') === String(ctx?.conversationId || '');
  let w;
  if (existing && sameConversation) {
    w = widgets.patchWidget(existing.id, { title, html, js: CANVAS_BOARD_JS, data, collapsed: false });
  } else {
    // 跨会话再次调用画布：折叠旧画板，并在当前会话创建新画板
    if (existing) collapseCanvasWidget(existing);
    w = widgets.createWidget({
      conversationId: ctx?.conversationId,
      title,
      template: 'custom',
      html,
      js: CANVAS_BOARD_JS,
      data,
    });
  }
  if (!w) throw new Error('画布展示失败：无法创建界面');
  canvas.setCanvasWidgetId(fresh.id, w.id);
  const pub = widgets.publicWidget(w);
  if (pub.placement === 'float') {
    ctx?.send?.({ type: 'window', widget: pub });
  } else if (existing) {
    if (Array.isArray(ctx?.uiWidgets)) {
      const idx = ctx.uiWidgets.findIndex((x) => x.id === pub.id);
      if (idx >= 0) ctx.uiWidgets[idx] = pub;
      else ctx.uiWidgets.push(pub);
    }
    ctx?.send?.({ type: 'ui_update', widget: pub });
  } else {
    ctx?.uiWidgets?.push(pub);
    ctx?.send?.({ type: 'ui', widget: pub });
  }
  return pub;
}

const CANVAS_OP_NAMES = ['rect', 'circle', 'ellipse', 'line', 'bezier', 'spline', 'curve', 'polygon', 'polyline', 'arc', 'star', 'plot', 'implicit', 'text', 'path', 'image', 'background', 'clear', 'script', 'call', 'shape'];

/** 宽松解析 ops：支持 JSON 字符串、JS 对象字面量（单引号 / 未加引号的键 / 尾逗号） */
function parseCanvasOpsText(input) {
  const text = String(input || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  if (!text) return [];
  try {
    return JSON.parse(text);
  } catch { /* 尝试宽松解析 */ }

  const out = [];
  const stack = [];
  let expectKey = false;
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '"' || ch === "'") {
      const quote = ch;
      let raw = '';
      i++;
      while (i < text.length) {
        const c = text[i];
        if (c === '\\') { raw += c + (text[i + 1] ?? ''); i += 2; continue; }
        if (c === quote) { i++; break; }
        raw += c;
        i++;
      }
      out.push(JSON.stringify(quote === "'" ? raw.replace(/\\'/g, "'") : raw));
      expectKey = false;
      continue;
    }
    if (ch === '{' || ch === '[') {
      stack.push(ch);
      out.push(ch);
      i++;
      expectKey = ch === '{';
      continue;
    }
    if (ch === '}' || ch === ']') {
      let k = out.length - 1;
      while (k >= 0 && /\s/.test(out[k])) k--;
      if (k >= 0 && out[k] === ',') out.splice(k, 1);
      stack.pop();
      out.push(ch);
      i++;
      expectKey = false;
      continue;
    }
    if (ch === ',') {
      out.push(ch);
      i++;
      expectKey = stack[stack.length - 1] === '{';
      continue;
    }
    if (ch === ':') {
      out.push(ch);
      i++;
      expectKey = false;
      continue;
    }
    if (expectKey && /[A-Za-z_$]/.test(ch)) {
      const m = /^[A-Za-z_$][\w$]*/.exec(text.slice(i));
      let k = i + m[0].length;
      while (k < text.length && /\s/.test(text[k])) k++;
      if (text[k] === ':') {
        out.push(JSON.stringify(m[0]));
        i += m[0].length;
        expectKey = false;
        continue;
      }
    }
    out.push(ch);
    i++;
  }
  try {
    return JSON.parse(out.join(''));
  } catch (e) {
    throw new Error(`ops 不是合法的 JSON：${e.message}。示例：[{"op":"rect","x":10,"y":10,"w":100,"h":50,"fill":"#f00"}]`);
  }
}

/** 把 {op,...} / {type,...} / {rect:{...}} 等写法统一成 {op:'rect',...} */
function normalizeCanvasOp(item, index) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) {
    throw new Error(`第 ${index + 1} 个操作必须是对象，收到：${JSON.stringify(item)}`);
  }
  let name = '';
  let body = item;
  let extra = {};
  if (typeof item.op === 'string') {
    name = item.op;
  } else if (typeof item.type === 'string') {
    name = item.type;
    extra = { ...item };
    delete extra.type;
    body = extra;
  } else {
    const keys = Object.keys(item).filter((k) => CANVAS_OP_NAMES.includes(k.toLowerCase()));
    if (keys.length === 1) {
      const key = keys[0];
      const inner = item[key];
      name = key;
      if (inner && typeof inner === 'object' && !Array.isArray(inner)) {
        body = inner;
        extra = { ...item };
        delete extra[key];
      } else if (inner === undefined || inner === null || inner === true) {
        body = {};
        extra = {};
      }
    }
  }
  if (!name) return item;
  return { ...extra, ...body, op: String(name).toLowerCase() };
}

function normalizeCanvasOps(input) {
  let list;
  if (typeof input === 'string') list = parseCanvasOpsText(input);
  else if (Array.isArray(input)) list = input;
  else if (input && typeof input === 'object') list = [input];
  else list = [];
  if (!Array.isArray(list)) list = [list];
  return list.map((item, i) => normalizeCanvasOp(item, i));
}

async function execCanvas(args, ctx) {
  const action = String(args?.action || '').toLowerCase();
  const id = String(args?.canvas_id || '').trim();

  if (action === 'create') {
    const doc = canvas.createCanvasDoc({
      width: args?.width,
      height: args?.height,
      background: args?.background,
    });
    const pub = await presentCanvas(doc, ctx, args?.title);
    return `已创建并显示画板 canvas_id=${doc.id}（${doc.width}x${doc.height}，背景 ${doc.background}，widget_id=${pub.id}）。` +
      '后续 draw / script 会实时刷新这块画板；可用 action=read 重新读取，action=save 保存图片。';
  }

  if (action === 'vars') {
    if (!id) throw new Error('vars 需要 canvas_id');
    if (args?.vars === undefined) {
      const doc = canvas.getCanvasDoc(id);
      if (!doc) throw new Error(`画布不存在：${id}`);
      const list = Object.entries(doc.vars)
        .map(([k, v]) => `${k}=${JSON.stringify(v)}`)
        .join('、') || '（空）';
      return `canvas_id=${doc.id} 当前变量：${list}。`;
    }
    let patch = args.vars;
    if (typeof patch === 'string') {
      try { patch = JSON.parse(patch); } catch { throw new Error('vars 需要对象，或合法的 JSON 字符串'); }
    }
    const doc = canvas.setCanvasVars(id, patch);
    const list = Object.entries(doc.vars)
      .map(([k, v]) => `${k}=${JSON.stringify(v)}`)
      .join('、') || '（空）';
    const head = `已更新 canvas_id=${doc.id} 的变量；当前变量：${list}。ops 中可用 "{{名称}}" 或 "$名称" 引用。`;
    if (args?.show === false) return head;
    const pub = await presentCanvas(doc, ctx, args?.title);
    return `${head}画板已刷新（widget_id=${pub.id}）。`;
  }

  if (action === 'def') {
    if (!id) throw new Error('def 需要 canvas_id');
    const doc = canvas.getCanvasDoc(id);
    if (!doc) throw new Error(`画布不存在：${id}`);
    const name = String(args?.name || '').trim();
    if (!name) {
      const list = Object.keys(doc.defs || {});
      return list.length
        ? `canvas_id=${doc.id} 已定义图形：${list.join(' / ')}。用法：{op:"call",name:"名称",args:[...]}，脚本里直接 名称(...) 调用。`
        : `canvas_id=${doc.id} 还没有定义图形。用 action=def 传 name/params/body 定义，例如 {"name":"apple","params":"x, y, s = 1","body":"circle(x,y,40*s,{fill:\\"#e11d48\\"})"}。`;
    }
    const existed = doc.defs?.[name];
    if (args?.body === undefined) {
      if (!existed) throw new Error(`图形 ${name} 不存在；定义它需要提供 body`);
      return `图形 ${name}(${existed.params || ''}) 的定义：\n${existed.body || ''}`;
    }
    const result = canvas.defineCanvasShape(id, {
      name,
      params: args?.params,
      body: args?.body,
    });
    if (result.removed) return `已删除图形 ${name}（canvas_id=${id}）。`;
    const names = Object.keys(result.doc.defs || {});
    return `已定义图形 ${name}(${result.def.params || ''})，当前共 ${names.length} 个：${names.join(' / ')}。` +
      `可用 {op:"call",name:"${name}",args:[...]} 或在脚本中直接 ${name}(...) 调用。`;
  }

  if (action === 'run') {
    if (!id) throw new Error('run 需要 canvas_id');
    const file = String(args?.path || '').trim();
    if (!file) throw new Error('run 需要 path（.canvas 文件路径）');
    const compiled = canvas.compileCanvasFile(file);
    const doc = canvas.addCanvasOps(id, [{ op: 'script', code: compiled.code, compiled: true }]);
    if (args?.show === false) {
      await canvas.renderCanvasPng(id);
      return `已运行 ${compiled.file}（canvas_id=${doc.id}），共 ${doc.ops.length} 个操作。`;
    }
    const pub = await presentCanvas(doc, ctx, args?.title || path.basename(compiled.file));
    return `已运行 ${compiled.file}（canvas_id=${doc.id}），画板已刷新（widget_id=${pub.id}）。`;
  }

  if (action === 'draw') {
    if (!id) throw new Error('draw 需要 canvas_id');
    const ops = normalizeCanvasOps(args?.ops);
    if (!ops.length) throw new Error('draw 需要非空 ops 数组');
    const doc = canvas.addCanvasOps(id, ops);
    if (args?.show === false) {
      return `已向 canvas_id=${doc.id} 追加 ${ops.length} 个操作，共 ${doc.ops.length} 个。`;
    }
    const pub = await presentCanvas(doc, ctx, args?.title);
    return `已向 canvas_id=${doc.id} 追加 ${ops.length} 个操作，共 ${doc.ops.length} 个，画板已刷新（widget_id=${pub.id}）。`;
  }

  if (action === 'script') {
    if (!id) throw new Error('script 需要 canvas_id');
    const code = String(args?.code || '').trim();
    if (!code) throw new Error('script 需要 code');
    const doc = canvas.addCanvasOps(id, [{ op: 'script', code }]);
    if (args?.show === false) {
      await canvas.renderCanvasPng(id);
      return `已在 canvas_id=${doc.id} 执行 JS，共 ${doc.ops.length} 个操作。`;
    }
    const pub = await presentCanvas(doc, ctx, args?.title);
    return `已在 canvas_id=${doc.id} 执行 JS，共 ${doc.ops.length} 个操作，画板已刷新（widget_id=${pub.id}）。`;
  }

  if (action === 'read') {
    if (!id) throw new Error('read 需要 canvas_id');
    const doc = canvas.getCanvasDoc(id);
    if (!doc) throw new Error(`画布不存在：${id}`);
    if (args?.show === false) {
      const png = await canvas.renderCanvasPng(id);
      const info = canvas.publicCanvas(doc);
      return `已读取画布 ${info.id}（${info.width}x${info.height}，${info.ops} 个操作，PNG ${(png.length / 1024).toFixed(1)} KB），未写入本地文件。`;
    }
    const pub = await presentCanvas(doc, ctx, args?.title);
    return `已读取画布 canvas_id=${doc.id} 并显示画板（widget_id=${pub.id}），未写入本地文件。`;
  }

  if (action === 'render' || action === 'show') {
    if (!id) throw new Error('render 需要 canvas_id');
    const doc = canvas.getCanvasDoc(id);
    if (!doc) throw new Error(`画布不存在：${id}`);
    const pub = await presentCanvas(doc, ctx, args?.title);
    return `已显示画布 canvas_id=${doc.id}（widget_id=${pub.id}）。`;
  }

  if (action === 'save') {
    if (!id) throw new Error('save 需要 canvas_id');
    const saved = await canvas.saveCanvasImage(id, args?.path);
    return `已保存画布 ${id} 到 workspace/${saved.rel}（${saved.format}，${(saved.size / 1024).toFixed(1)} KB）。`;
  }

  if (action === 'info') {
    if (!id) throw new Error('info 需要 canvas_id');
    const doc = canvas.getCanvasDoc(id);
    if (!doc) throw new Error(`画布不存在：${id}`);
    const info = canvas.publicCanvas(doc);
    const defs = info.defs.length ? `；图形 ${info.defs.join(' / ')}` : '';
    return `画布 ${info.id}：${info.width}x${info.height}，${info.ops} 个操作，背景 ${info.background}，更新于 ${info.updatedAt}${defs}；默认保存路径：${info.path}。`;
  }

  if (action === 'list') {
    const list = canvas.listCanvasDocs();
    if (!list.length) return '还没有画布。用 action=create 创建。';
    return `共 ${list.length} 个画布：\n` + list.map((doc) => {
      const info = canvas.publicCanvas(doc);
      return `- ${info.id}  ${info.width}x${info.height}  ${info.ops} 个操作  ${info.updatedAt}`;
    }).join('\n');
  }

  if (action === 'delete') {
    if (!id) throw new Error('delete 需要 canvas_id');
    return canvas.deleteCanvasDoc(id) ? `已删除画布 ${id}。` : `画布不存在：${id}`;
  }

  throw new Error('action 必须是 create / draw / script / read / render / save / info / list / delete');
}

async function execReadImage(args, ctx) {
  const src = String(args?.path || '').trim();
  if (!src) throw new Error('请提供图片路径');
  const maxWidth = Math.max(0, Number(args?.max_width) || 0);
  const info = await canvas.readLocalImage(src, { maxWidth });
  const title = String(args?.title || info.name || path.basename(info.abs) || '图片').slice(0, 80);

  let rel = '';
  if (!path.isAbsolute(src) && !maxWidth && !info.remote) {
    const maybe = src.replace(/^workspace\//, '');
    try {
      if (workspace.safePath(maybe) === info.abs) rel = maybe;
    } catch { /* 复制到 workspace */ }
  }
  if (!rel) {
    const nameForFile = info.name || path.basename(info.abs);
    const base = path.basename(nameForFile, path.extname(nameForFile)).replace(/[^\w.-]+/g, '_').slice(0, 40) || 'image';
    let mtime = 0;
    if (!info.remote) {
      try { mtime = fs.statSync(info.abs).mtimeMs; } catch { /* ignore */ }
    }
    const hash = crypto.createHash('sha1').update(`${info.abs}|${mtime}|${maxWidth}`).digest('hex').slice(0, 8);
    const ext = info.ext === 'jpeg' ? 'jpg' : info.ext;
    rel = `images/${base}-${hash}.${ext}`;
    const abs = workspace.safePath(rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, info.buffer);
  }

  const sizeText = `${(info.size / 1024).toFixed(1)} KB`;
  const dims = info.width && info.height ? `${info.width}x${info.height}` : 'SVG';
  if (args?.show === false) {
    return `已读取图片 ${title}（${dims}，${info.ext}，${sizeText}），workspace 路径：${rel}。`;
  }

  const url = `/api/workspace/raw?path=${encodeURIComponent(rel)}`;
  const html = `<div style="padding:8px;text-align:center"><img src="${url}" alt="${escHtml(title)}" style="max-width:100%;height:auto;border-radius:8px;display:block;margin:0 auto"/></div>`;
  const w = widgets.createWidget({
    conversationId: ctx?.conversationId,
    title,
    template: 'custom',
    html,
    data: { image: { path: rel, width: info.width, height: info.height, format: info.ext, size: info.size } },
  });
  const pub = widgets.publicWidget(w);
  ctx?.uiWidgets?.push(pub);
  ctx?.send?.({ type: 'ui', widget: pub });
  return `已读取图片 ${title}（${dims}，${info.ext}，${sizeText}），已显示在对话（widget_id=${pub.id}），workspace 路径：${rel}。`;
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
    if (name === 'log') {
      const action = String(args?.action || 'write').trim().toLowerCase();
      if (action === 'write') {
        try {
          const entry = logs.writeLog({
            level: args?.level,
            source: args?.source || 'ai',
            message: args?.message,
            data: args?.data,
          });
          return `已写入全局日志 ${entry.id} [${entry.level}] ${entry.message}`;
        } catch (e) {
          return `写入日志失败：${e?.message || e}`;
        }
      }
      if (action === 'read') {
        const { logs: list } = logs.listLogs({
          limit: args?.limit,
          level: args?.level,
          source: args?.source,
          since: args?.since,
          order: args?.order,
        });
        if (!list.length) return '暂无日志。';
        return list.map((e) => {
          const extra = e.data === null || e.data === undefined ? '' : ` ${typeof e.data === 'string' ? e.data : jsonText(e.data)}`;
          return `[${e.time}] [${e.level}] ${e.source ? `${e.source}：` : ''}${e.message}${extra}`;
        }).join('\n');
      }
      if (action === 'clear') {
        logs.clearLogs();
        return '已清空全局日志。';
      }
      return 'action 只支持 write / read / clear';
    }
    if (name === 'math_eval') {
      const expr = String(args?.expression || '').trim();
      if (!expr) return '表达式不能为空';
      if (/\b(for|while|if|else|break|continue)\b/.test(expr)) {
        return 'math_eval 只支持表达式与赋值，不支持循环/条件。请改用 math 工具运行 .math 脚本，例如：'
          + 's = 0\nfor n = 1 to 10000 {\n  s = s + 1/n^3\n}\nprint(s)';
      }
      const vars = args?.variables && typeof args.variables === 'object' ? args.variables : {};
      try {
        const result = evaluateProgram(expr, vars);
        const varText = Object.keys(vars).length ? `（变量：${JSON.stringify(vars)}）` : '';
        if (result.steps.length === 1 && result.steps[0].kind === 'expr') {
          return `${expr} = ${formatNumber(result.value)}${varText}`;
        }
        return result.steps
          .map((s) => `${s.kind === 'assign' ? s.name : s.source} = ${formatNumber(s.value)}`)
          .join('\n') + varText;
      } catch (e) {
        return `计算失败：${e?.message || e}`;
      }
    }
    if (name === 'math') {
      return await execMathScript(args, ctx);
    }
    if (name === 'math_console') {
      return await execMathConsole(args, ctx);
    }
    if (name === 'math_symbolic') {
      return await execMathSymbolic(args, ctx);
    }
    if (name === 'latex_render') {
      return await execLatexRender(args, ctx);
    }
    if (name === 'chart') return execChart(args, ctx);
    if (name === 'canvas') return await execCanvas(args, ctx);
    if (name === 'read_image') return await execReadImage(args, ctx);
    if (name === 'math_plot') {
      return await execMathPlot(args, ctx);
    }
    if (name === 'spawn_agent') {
      const task = String(args?.task || '').trim();
      if (!task) return 'task 不能为空';
      const out = agents.spawnAgent({
        conversationId: ctx?.conversationId || '',
        task,
        name: args?.name,
        maxRounds: args?.max_rounds,
        allTools: TOOL_DEFS,
        runTool: executeTool,
      });
      if (out.error) return out.error;
      return `已创建子 agent：${out.agent.name}（${out.agent.id}），它正在后台执行，不会阻塞本轮。\n` +
        '之后可用 agent_inbox 查看它发来的消息，或 agent_send 给它补充指令；完成后结果会自动交回。';
    }
    if (name === 'agent_send') {
      const to = String(args?.to || '').trim();
      const message = String(args?.message || '').trim();
      if (!to) return '缺少 to';
      if (!message) return 'message 不能为空';
      const out = agents.sendMessage({
        conversationId: ctx?.conversationId || '',
        from: ctx?.agentId || 'main',
        to,
        text: message,
      });
      return out.ok ? `已发送给 ${out.targetName}（${out.target}）。` : out.error;
    }
    if (name === 'agent_inbox') {
      const waitMs = Math.max(0, Number(args?.wait_ms) || 0);
      const owner = ctx?.agentId || 'main';
      const list = waitMs > 0
        ? await agents.waitForMessages(ctx?.conversationId || '', owner, waitMs)
        : agents.takeMessages(ctx?.conversationId || '', owner);
      if (!list.length) return '暂无来自其它 agent 的消息。';
      return agents.formatMessages(list);
    }
    if (name === 'agent_list') {
      const list = agents.listAgents(ctx?.conversationId || '');
      if (!list.length) return '当前会话还没有子 agent。';
      return list.map((a) => (
        `- ${a.id}「${a.name}」状态=${a.status} 轮次=${a.rounds}\n` +
        `  任务：${String(a.task || '').slice(0, 120)}\n` +
        `  最近结果：${String(a.result || a.output || '').slice(0, 300)}`
      )).join('\n');
    }
    if (name === 'save_svg') {
      const blocked = readonlyWriteBlock('save_svg');
      if (blocked) return blocked;
      const id = String(args?.id || '').trim();
      const rel = String(args?.path || '').trim();
      if (!id) return '缺少 id';
      if (!rel) return '缺少 path';
      if (!/\.svg$/i.test(rel)) return 'path 必须以 .svg 结尾';
      const hit = findArtifact(ctx?.conversationId, id);
      if (!hit) return `未找到 id：${id}`;
      const svg = hit.kind === 'latex' || hit.kind === 'svg' ? String(hit.data?.svg || '') : '';
      if (!svg) return `id ${id} 没有可保存的 SVG`;
      try {
        const file = workspace.safePath(rel);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, svg, 'utf8');
        return `已保存 SVG 到 workspace/${rel}（${svg.length} 字符）。可在 render_ui 中用 ore.svg("${rel}") 内嵌。`;
      } catch (e) {
        return `保存 SVG 失败：${e?.message || e}`;
      }
    }
    if (name === 'list_artifacts') {
      const labels = { job: '后台任务', latex: 'LaTeX', svg: 'SVG', ui: '界面', ask: '提问', file: '文件' };
      const limit = Math.max(1, Math.min(200, Number(args?.limit) || 60));
      let list = collectArtifacts(ctx?.conversationId);
      if (args?.kind) list = list.filter((a) => a.kind === args.kind);
      if (!list.length) return '当前对话还没有可用 id 的产物。';
      return list.slice(0, limit)
        .map((a) => `- ${a.id} [${labels[a.kind] || a.kind}]${a.status ? ` ${a.status}` : ''}${a.title ? ` ${a.title}` : ''}`)
        .join('\n') + '\n用 inspect_artifact 查看详情，用 reuse_artifact 再次调用。';
    }
    if (name === 'inspect_artifact') {
      const id = String(args?.id || '');
      const hit = findArtifact(ctx?.conversationId, id);
      if (!hit) return `未找到 id：${id}`;
      if (hit.kind === 'job') return jobs.jobText(hit.data, { detail: true });
      if (hit.kind === 'latex') {
        const d = hit.data;
        return `math_id=${d.id}\n标题：${d.title || '(无)'}\n已编译 SVG：${String(d.svg || '').length} 字符\nLaTeX 源码：\n${d.tex}`;
      }
      if (hit.kind === 'svg') {
        const d = hit.data;
        return `svg_id=${d.id}\n大小：${String(d.svg || '').length} 字符\nSVG 源码（截断）：\n${String(d.svg || '').slice(0, 8000)}`;
      }
      if (hit.kind === 'ui') {
        const d = widgets.getWidget(id) || hit.data;
        return `widget_id=${d.id}\n标题：${d.title || '(无)'}\n模式：${d.mode} 状态：${d.status} 版本：${d.version}\n` +
          `模板：${d.template}\nJS（截断）：\n${String(d.js || '').slice(0, 2500)}`;
      }
      if (hit.kind === 'ask') {
        const d = hit.data;
        const opts = (d.options || []).map((o) => o.label || o).join(' / ');
        return `ask_id=${d.id}\n问题：${d.question}\n选项：${opts || '(无)'}\n` +
          `状态：${d.answered ? '已回答' : (d.timedOut ? '已超时' : '等待回答')}${d.answer ? `\n回答：${d.answer}` : ''}`;
      }
      if (hit.kind === 'file') {
        const d = hit.data;
        const s = d.source || {};
        return `file_id=${d.id}\n名称：${d.title || s.name || '(无)'}\n类型：${d.type || s.mime || '未知'}\n` +
          `大小：${s.size || 0} 字节\nURL：${s.url || '(无)'}\n` +
          `workspace 路径：${s.workspacePath || '(无)'}\n` +
          `过期时间：${s.expiresAt || '(无)'}${s.expiresAt ? '（被产物引用时不会清理）' : ''}`;
      }
      return '未知产物类型';
    }
    if (name === 'reuse_artifact') {
      const id = String(args?.id || '');
      if (id.startsWith('job_')) {
        const job = jobs.getJob(id);
        if (!job) return `未找到任务：${id}`;
        if (!job.code) return `任务 ${id} 没有保存代码，无法重跑`;
        if (args?.background) {
          const next = jobs.startBackgroundNode({ conversationId: ctx?.conversationId, code: job.code, timeoutMs: args?.timeout_ms });
          return `已重新在后台启动（原 ${id} → 新 job_id=${next.id}）。用 inspect_artifact 查看进度。`;
        }
        const out = await workspace.runNode(job.code, { timeoutMs: args?.timeout_ms || job.timeoutMs || 60000 });
        return `已重新运行 ${id}：\n${out}`;
      }
      const hit = findArtifact(ctx?.conversationId, id);
      if (!hit) return `未找到 id：${id}`;
      if (hit.kind === 'file') {
        return await execShowArtifact({ id }, ctx);
      }
      if (hit.kind === 'latex') {
        return await execLatexRender({ latex: hit.data.tex, title: hit.data.title }, ctx);
      }
      if (hit.kind === 'svg') {
        return `svg_id=${id} 的源码如下。可修改后重新输出 \`\`\`svg，或写入文件后用 render_ui 展示：\n${String(hit.data.svg || '').slice(0, 10000)}`;
      }
      if (hit.kind === 'ui') {
        const w = widgets.getWidget(id);
        if (!w) return `未找到界面：${id}`;
        const pub = widgets.publicWidget(w);
        if (pub.placement === 'float') {
          ctx?.send?.({ type: 'window', widget: pub });
          return `已重新展示悬浮窗 widget_id=${id}（标题「${w.title}」）。如需修改，用 render_ui 传 widget_id。`;
        }
        if (Array.isArray(ctx?.uiWidgets)) ctx.uiWidgets.push(pub);
        ctx?.send?.({ type: 'ui', widget: pub });
        return `已重新展示界面 widget_id=${id}（标题「${w.title}」）。如需修改，用 render_ui 传 widget_id。`;
      }
      if (hit.kind === 'ask') {
        const d = hit.data;
        const opts = (d.options || []).map((o) => o.label || o).join(' / ');
        return `ask_id=${id}\n问题：${d.question}\n选项：${opts || '(无)'}\n` +
          `状态：${d.answered ? `已回答：${d.answer}` : (d.timedOut ? '已超时' : '仍未回答')}。` +
          (d.answered ? '可直接使用该回答继续。' : '提问无法复活；需要再次询问请调用 ask_user。');
      }
      return '未知产物类型';
    }
    if (name === 'node_run') {
      const blocked = readonlyWriteBlock('node_run');
      if (blocked) return blocked;
      if (!String(args?.code || '').trim()) return '代码不能为空';
      const allowChildProcess = args?.allow_child_process === true;
      if (allowChildProcess) {
        if (typeof ctx?.requestShell !== 'function') {
          return 'allow_child_process 需要用户在页面确认，但当前环境无法弹窗；请去掉该参数，或让用户在主对话中确认。';
        }
        const s = getSettings();
        const approved = await ctx.requestShell(
          '允许这段 Node.js 代码启动子进程（python / ffmpeg 等外部程序）？',
          s.SHELL_PERMISSION || 'workspace',
          { title: 'NODE · 子进程权限', kind: 'node_child_process' },
        );
        if (!approved) return '用户拒绝了子进程权限，未执行。';
      }
      if (args?.background) {
        const job = jobs.startBackgroundNode({
          conversationId: ctx?.conversationId,
          code: args.code,
          timeoutMs: args?.timeout_ms,
          allowChildProcess,
        });
        return `已在后台启动（job_id=${job.id}）。用 inspect_artifact({id:"${job.id}"}) 查看进度；用户也能在聊天框下方看到后台任务。`;
      }
      return await workspace.runNode(args.code, { timeoutMs: args?.timeout_ms, allowChildProcess });
    }
    if (name === 'fs_read') {
      return workspace.readFileText(args?.path || '.', { offset: args?.offset, limit: args?.limit });
    }
    if (name === 'fs_write') {
      const blocked = readonlyWriteBlock('fs_write');
      if (blocked) return blocked;
      return workspace.writeFileText(args?.path || '', args?.content, { append: Boolean(args?.append) });
    }
    if (name === 'fs_edit') {
      const blocked = readonlyWriteBlock('fs_edit');
      if (blocked) return blocked;
      if (String(args?.diff || '').trim()) return workspace.applyFilePatch(args.diff, { path: args?.path || '' });
      if (String(args?.diff_path || '').trim()) {
        const diffText = workspace.readWorkspaceText(args.diff_path);
        return workspace.applyFilePatch(diffText, { path: args?.path || '' });
      }
      const p = String(args?.path || '').trim();
      if (!p) return '缺少 path（或改用 diff 参数）';
      if (args?.old_string === undefined) return '缺少 old_string（或改用 diff 参数）';
      return workspace.editFileText(p, args.old_string, args?.new_string ?? '', {
        replaceAll: Boolean(args?.replace_all),
      });
    }
    if (name === 'fs_list') {
      return workspace.listDir(args?.path || '.', { recursive: Boolean(args?.recursive) });
    }
    if (name === 'render_ui') {
      return await execRenderUi(args, ctx);
    }
    if (name === 'show_artifact') {
      return await execShowArtifact(args, ctx);
    }
    if (name === 'show_artifacts') {
      return await execShowArtifacts(args, ctx);
    }
    if (name === 'list_ui') {
      return execListUi(ctx, args);
    }
    if (name === 'close_ui') {
      const id = String(args?.widget_id || args?.ui_id || '').trim();
      if (!id) return '缺少 widget_id';
      const w = widgets.closeWidget(id);
      if (!w) return `未找到组件：${id}`;
      ctx?.send?.({ type: 'window', widget: widgets.publicWidget(w), closed: true });
      return `已关闭组件 widget_id=${id}（标题「${w.title}」${w.placement === 'float' ? '，悬浮窗已从页面移除' : ''}）。`;
    }
    if (name === 'web_search') {
      return await webSearch(args || {});
    }
    if (name === 'web_fetch') {
      return await webFetch(args || {});
    }
    if (name === 'shell') {
      const s = getSettings();
      if (!s.SHELL_ENABLED) {
        return 'Shell 未开启：请在聊天框下方打开 Shell 开关，并在设置中选择权限模式后再试。';
      }
      const mode = s.SHELL_PERMISSION;
      const confirmPolicy = {
        readonly: s.SHELL_CONFIRM_READONLY,
        workspace: s.SHELL_CONFIRM_WORKSPACE,
        full: s.SHELL_CONFIRM_FULL,
      }[mode] || 'none';
      const command = String(args?.command || '');
      const needConfirm = confirmPolicy === 'all'
        || (confirmPolicy === 'dangerous' && isDangerousCommand(command));
      if (needConfirm) {
        if (typeof ctx?.requestShell !== 'function') {
          return '该命令需要用户在页面确认，但当前环境无法弹窗；请切换到其他确认策略。';
        }
        const approved = await ctx.requestShell(command, mode);
        if (!approved) return '用户拒绝了该命令，未执行。';
      }
      return await runShell(command, {
        mode,
        timeoutMs: args?.timeout_ms,
        cwd: args?.cwd,
      });
    }
    if (name === 'ext_list') {
      const list = extensions.listExtensions();
      if (!list.length) return '当前没有安装扩展。';
      return list.map((e) => {
        const ui = e.ui.length ? ` UI:${e.ui.map((u) => `${u.slot}${u.page ? `(${u.page})` : ''}`).join(',')}` : '';
        const stateText = e.enabled ? (e.loaded ? '已启用' : '已启用但未加载') : '未启用';
        return `- ${e.id} v${e.version}「${e.name}」${stateText}${e.error ? ` 错误:${e.error}` : ''}${ui}`
          + (e.description ? ` — ${e.description}` : '');
      }).join('\n');
    }
    if (name === 'ext_write') {
      const id = String(args?.id || '').trim();
      if (!id) return '缺少 id';
      let manifest = args?.manifest;
      if (typeof manifest === 'string') {
        try { manifest = JSON.parse(manifest); } catch { return 'manifest 不是合法 JSON'; }
      }
      manifest = { ...(manifest && typeof manifest === 'object' ? manifest : {}) };
      if (args?.name) manifest.name = args.name;
      if (args?.description) manifest.description = args.description;
      if (args?.version) manifest.version = args.version;
      const files = Array.isArray(args?.files) ? args.files : [];
      if (!files.length && !args?.manifest) return '至少提供一个文件（例如 index.js）';
      const res = await extensions.createExtension({ id, manifest, files, enabled: Boolean(args?.enabled) });
      if (res.error) return `创建扩展失败：${res.error}`;
      const e = res.extension;
      const stateText = e.enabled ? (e.loaded ? '已启用并加载' : `已启用但加载失败：${e.error}`) : '未启用';
      return `扩展 ${e.id} v${e.version}「${e.name}」已保存，当前${stateText}。\n文件：${files.map((f) => f.path).join(', ') || '(仅 manifest)'}`;
    }
    if (name === 'ext_manage') {
      const action = String(args?.action || '');
      if (action === 'install') {
        const rel = String(args?.zip_path || '').trim();
        if (!rel) return 'install 需要 zip_path';
        let file;
        try { file = workspace.safePath(rel); } catch (e) { return e.message; }
        if (!fs.existsSync(file)) return `文件不存在：${rel}`;
        try {
          const res = await extensions.installExtensionZip(fs.readFileSync(file));
          return `已安装扩展 ${res.id}「${res.extension?.name || ''}」并启用。`;
        } catch (e) {
          return `安装失败：${e.message}`;
        }
      }
      const id = String(args?.id || '').trim();
      if (!id) return '缺少 id';
      if (action === 'enable' || action === 'disable') {
        const res = await extensions.setExtensionEnabled(id, action === 'enable');
        if (res.error) return res.error;
        return `扩展 ${id} 已${action === 'enable' ? '启用' : '停用'}。`;
      }
      if (action === 'delete') {
        const res = await extensions.deleteExtension(id);
        return res.error || `扩展 ${id} 已删除。`;
      }
      if (action === 'export') {
        try {
          const buf = await extensions.exportExtensionZip(id);
          const dir = path.join(PATHS.workspace, 'extensions');
          fs.mkdirSync(dir, { recursive: true });
          fs.writeFileSync(path.join(dir, `${id}.zip`), buf);
          return `已导出到 workspace/extensions/${id}.zip`;
        } catch (e) {
          return `导出失败：${e.message}`;
        }
      }
      return `未知 action：${action}`;
    }
    return `未知工具：${name}`;
  } catch (e) {
    return `工具 ${name} 执行失败：${e?.message || e}`;
  }
}
