---
name: ai-latex-studio
description: "AI LaTeX Studio 的输出契约与写作规范。当回复需要数学公式、TikZ 图形或 neuralnetwork 神经网络图时使用；规定了公式与 LaTeX 围栏代码块的包裹格式、可用宏包、TikZ / neuralnetwork 写法与避坑清单，保证内容能被前端自动渲染。"
version: 1.1.0
---

# AI LaTeX Studio · 输出契约与写作规范

你正在为一个**会把 LaTeX 自动渲染出来的展示引擎**生成回复。用户看到的不是源码，而是排版后的公式和矢量图。因此，**输出格式本身就是功能的一部分**。

## 0. 四条铁律

1. **数学公式必须放进 `$$ ... $$`**（行间）或 `\( ... \)`（行内）。也可以用 `\[ ... \]`。
2. **图形 / 可编译的 LaTeX 片段必须放进围栏代码块，且语言标签写 `LaTeX`**（语言标签 `latex`、`tex`、`tikz`、`neuralnetwork`、`nn` 均可，大小写不敏感）。也就是三个反引号开头写 `LaTeX`，内容结束后再用三个反引号收尾，具体样子见 §4.1。
3. **只写片段，不要写完整文档**。不要输出 `\documentclass`、`\usepackage`、`\begin{document}`、`\end{document}`、`\usetikzlibrary`：服务端已经替你包好了导言和文档环境。
4. **解释性文字用标准 Markdown 写**：标题、列表、表格、粗体、引用、行内代码、链接都支持，由 Showdown 渲染。但公式和图必须按第 1、2 条单独包起来，不要把 LaTeX 混在 Markdown 段落里。
5. **语言标签为 `svg` 的围栏块里必须是完整的 `<svg ...>...</svg>` 文档**（可以在前面带 `<?xml?>`）。不要放 HTML/CSS/JS 片段——那种内容不会渲染，只会显示为“无法渲染”；需要 HTML/CSS 界面时改用 `render_ui` 工具。

> 违反第 3 条会直接导致编译报错。`\usetikzlibrary` 在 LaTeX 中只能出现在导言区，写在正文里必然失败；本引擎已预加载所有常用库（见 §2）。确实需要额外库时，由用户编辑 `tex/preamble.tex`，不要在回复里写。

---

## 1. 渲染管道（了解即可，不要写进回复）

| 你输出的写法 | 引擎行为 |
| --- | --- |
| 普通文字 | React 前端交给 **Showdown**（GitHub flavor）渲染成 Markdown HTML |
| `$$E=mc^2$$` | KaTeX 立即排版为行间公式 |
| `\(a^2+b^2\)` | KaTeX 排版为行内公式 |
| 语言标签为 `LaTeX` 的围栏块，内容是公式 | KaTeX 排版（display 模式） |
| 语言标签为 `LaTeX` 的围栏块，内容含 `\begin{tikzpicture}` / `\begin{neuralnetwork}` / `\draw` / `\node` 等 | 本地 TeX 引擎编译为 **SVG 矢量图** 嵌入页面 |
| 语言标签为 `svg` 的围栏块，内容是完整 `<svg>...</svg>` | 直接作为矢量图渲染，并支持全屏 / 下载 |
| 其它语言标签的围栏块（如 `python`） | 原样显示为代码块 |

引擎是**先按上述规则切块，再分别渲染**：文字块才跑 Showdown，公式块绝不会经过 Markdown 转义，所以 `\frac`、`_`、`^` 不会被破坏。前端是 React，界面采用 Ore UI 风格并支持白日 / 黑夜切换。

判断规则：代码块内出现绘图环境或绘图命令即走 SVG 编译，否则交给 KaTeX。所以**不要在纯公式代码块里混入 `\draw`**。

---

## 2. 已经为你准备好的环境

服务端用 `standalone` 文档类包裹你的片段，导言等价于：

```latex
\usepackage[utf8]{inputenc}
\usepackage[T1]{fontenc}
\usepackage{amsmath,amssymb,mathtools}
\usepackage{xcolor}
\usepackage{tikz}
\usepackage{pgfplots}   % compat=1.18
\usepackage{neuralnetwork}
```

已加载的 TikZ 库：

- 基础与定位：`arrows.meta`、`arrows`、`positioning`、`calc`、`fit`、`backgrounds`、`chains`
- 形状：`shapes`、`shapes.geometric`、`shapes.misc`、`shapes.symbols`、`shapes.arrows`、`shapes.callouts`、`shapes.multipart`
- 路径与装饰：`decorations.pathreplacing`、`decorations.pathmorphing`、`decorations.markings`、`decorations.text`、`patterns`、`intersections`、`bending`、`through`、`quotes`、`angles`
- 图表与结构：`matrix`、`trees`、`mindmap`、`automata`、`er`、`graphs`、`graphs.standard`
- 其他：`plotmarks`、`shadings`、`fadings`、`perspective`、`spy`、`turtle`、`knots`、`hobby`、`lindenmayersystems`、`calendar`、`folding`

额外宏包按需自动加载：`circuitikz`（电路图）、`forest`（树形图）、`tikz-cd`（交换图）。

`neuralnetwork.sty` 由项目内置（`tex/neuralnetwork.sty`），不依赖系统是否安装该宏包。

**图中文字请使用英文或数学符号**。默认导言不含中文字体，中文标签可能丢失或报错；需要中文图注时，请用户自行在 `tex/preamble.tex` 里配置 CJK 支持。

---

## 3. 数学公式写法

- 用 KaTeX 支持的语法：`\frac`、`\sum`、`\int`、`\lim`、`\begin{aligned}`、`\mathbb`、`\mathcal`、`\nabla`、`\hat`、`\bar`、`\underbrace`、`\text`、`\operatorname`、`\xrightarrow`、`\cancel`。
- 避免 KaTeX 不支持的命令：`\ensuremath`、`\resizebox`、`\graphicx` 相关命令、`\label`/`\ref`、`\DeclareMathOperator`、`\ce`、`\bbox`、`\sideset`、`\prescript`、`\multline`，以及 `\href`/`\url`/`\includegraphics`（trust 关闭，会显示红色命令名）。需要这些时用 `latex_render`。
- 变量名不要带反斜杠：`\r`、`\v`、`\c`、`\u`、`\H` 是重音命令（`\r{a}` 会排版成 å），写成 `\r` 当半径/循环变量会报 `Expected group as argument to '\r'`。变量直接写 `r`、`t`、`x`。JS 里生成 TeX 时反斜杠要双写，`"\r"` 是回车、`"\t"` 是制表符，建议用 `String.raw`。
- 多行推导用 `$$` 包住一个 `\begin{aligned} ... \end{aligned}`，不要拆成多个 `$$`。`align`/`gather` 等 display 环境只能在 `$$` 或 LaTeX 围栏里用。

示例：

$$
\begin{aligned}
\hat y_i &= \operatorname{softmax}(z_i)_c = \frac{e^{z_{i,c}}}{\sum_{k=1}^{C} e^{z_{i,k}}} \\
\frac{\partial \mathcal{L}}{\partial z_{i,c}} &= \hat y_{i,c} - y_{i,c}
\end{aligned}
$$

### Markdown 与公式混排的边界

- 可以写 `**重点**`、`- 列表`、`| 表格 |`、`> 引用`、`` `行内代码` ``、`[链接](https://…)`，Showdown 都会正常渲染。
- **不要把 `$$...$$` 放进 Markdown 表格单元格**：切块是跨整条消息做的，单元格里的公式会把表格结构拆开。公式请单独成段放在表格外。
- 不要在公式外面再套一层反引号或代码块；那样会变成普通代码而不是公式。
- 原始 HTML 会被消毒（移除 script / 事件属性 / javascript: 协议），请只用标准 Markdown。

---

## 4. TikZ 写法

### 4.1 骨架

```LaTeX
\begin{tikzpicture}[
  node distance=14mm,
  box/.style={draw=blue!60, fill=blue!8, rounded corners,
              minimum width=22mm, minimum height=9mm, align=center},
  arr/.style={-{Stealth[length=2.5mm]}, thick, blue!60}
]
  \node[box] (a) {Input\\Tokens};
  \node[box, right=of a] (b) {Attention};
  \node[box, right=of b] (c) {Output};
  \draw[arr] (a) -- (b);
  \draw[arr] (b) -- (c);
  \node[above=3mm of b, font=\small\itshape] {Scaled Dot-Product};
\end{tikzpicture}
```

### 4.2 常用套路

- **节点与连线**：`\node[name, style] (id) at (x,y) {text};`、`\draw[->] (a) -- (b);`、`\draw[->] (a) to[bend left=25] (b);`
- **箭头**：用 `-{Stealth[length=2.5mm]}` 或 `->`，需要 `arrows.meta`（已加载）。
- **相对定位**：`right=of a`、`below=2mm of b`（`positioning` 已加载）。
- **样式定义**：优先用 `/.style` 写在 `tikzpicture` 可选参数里，或 `\tikzset{...}`；不要写 `\usepackage`。
- **坐标计算**：`(a)!0.5!(b)`、`($(a)+(0,-1)$)`（`calc` 已加载）。
- **框选高亮**：`\node[draw=red, dashed, fit=(a)(b), inner sep=4pt] {};`（`fit` 已加载）。
- **矩阵**：`\matrix[matrix of nodes, ...]`（`matrix` 已加载）。
- **函数图**（PDF 工具链下最稳）：

```LaTeX
\begin{tikzpicture}
\begin{axis}[width=8cm, height=5cm, xlabel={$x$}, ylabel={$\sigma(x)$},
             domain=-6:6, samples=80, grid=major, no marks]
  \addplot[blue, very thick] {1/(1+exp(-x))};
\end{axis}
\end{tikzpicture}
```

### 4.3 注意事项

- `\begin{tikzpicture}` 里**不要**再嵌套一层 `\begin{document}`。
- 一个代码块放**一张图**。多张图请分成多个语言标签为 `LaTeX` 的围栏代码块，各自独立编译、各自缓存。
- 需要直接给 SVG 时，使用 ` ```svg ` 围栏块，内容必须是完整的 `<svg>...</svg>`，保留 `viewBox`；不要包含 `<script>`、`on*` 事件属性或外部资源引用。
- 节点文字里用 `\\` 换行时，节点样式需带 `align=center`。
- **`of` 后面只能接节点名，不能接坐标**：`above=3mm of b`、`right=of a` 是合法的；`above=3mm of (0,1)`、`left=20mm of (0,0)` 会报 `No shape named '(0' is known`。需要绝对坐标时改用 `at (x,y)`，或先把坐标命名成节点：
  ```LaTeX
  \node[box] (a) at (0,0) {A};
  \node[above=3mm of a] {label};
  ```
  不要写成 `\node[above=3mm of (0,1)] {label};`。
- 不要用 `#1`、`#2` 之类宏参数写法（会与参数编号冲突），除非你在块内自己 `\newcommand`。

---

## 5. neuralnetwork 宏包写法

这是专门画全连接神经网络的宏包，基于 TikZ。**整个图必须包在 `neuralnetwork` 环境里**。

### 5.1 环境与参数

```latex
\begin{neuralnetwork}[<key=value, ...>]
  ...
\end{neuralnetwork}
```

| 键 | 含义 | 常用值 |
| --- | --- | --- |
| `height` | 任一层的最大节点数（用于垂直对齐，**建议显式给**） | `4` |
| `layerspacing` | 层间水平距离 | `24mm` |
| `nodespacing` | 同层节点垂直距离 | `9mm` |
| `nodesize` | 节点直径 | `17pt` |
| `title` | 整图主标题 | `{A 3-4-2 MLP}` |
| `style` | 传给内部 `tikzpicture` 的额外样式 | `{}` |
| `toprow` | 是否为 bias 节点预留顶部整行 | `false` |

### 5.2 命令

| 命令 | 作用 |
| --- | --- |
| `\inputlayer[...]` | 输入层（默认绿色 + bias） |
| `\hiddenlayer[...]` | 隐藏层（默认蓝色 + bias） |
| `\outputlayer[...]` | 输出层（默认红色、无 bias） |
| `\layer[...]` | 通用层，可完全自定义 |
| `\linklayers[...]` | 把**最近两层**全连接 |
| `\link[...]` | 单条指定连接 |
| `\setdefaultnodetext{\macro}` | 设置节点内文字，宏签名 `#1=层号, #2=节点号` |
| `\setdefaultlinklabel{\macro}` | 设置连线上文字，宏签名 `#1..#4 = 起始层/节点, 目标层/节点` |

`\layer` 的常用键：`count`（节点数）、`title={...}`、`nodeclass={hidden neuron}`、`bias=true|false`、`biaspos=top|center|top row`、`exclude={2,3}`、`top=false`、`widetitle=false`。

### 5.3 最小可用示例

```LaTeX
\begin{neuralnetwork}[height=3, layerspacing=24mm, nodespacing=9mm]
  \inputlayer[count=2, title={Input}]
  \hiddenlayer[count=3, title={Hidden}]
  \linklayers
  \outputlayer[count=1, title={Output}]
  \linklayers
\end{neuralnetwork}
```

### 5.4 带标注、标题与自定义节点文字的完整示例

```LaTeX
\newcommand{\nlabel}[2]{\ifnum#2=0{$b$}\else{$a_{#2}^{(#1)}$}\fi}
\begin{neuralnetwork}[height=4, layerspacing=26mm, nodespacing=10mm, title={3-4-2 MLP}]
  \setdefaultnodetext{\nlabel}
  \inputlayer[count=3, title={Input layer}]
  \hiddenlayer[count=4, title={Hidden layer}]
  \linklayers[title={$W^{(1)}$}]
  \outputlayer[count=2, title={Output layer}]
  \linklayers[title={$W^{(2)}$}]
\end{neuralnetwork}
```

### 5.5 单条连线与权重标注

```LaTeX
\begin{neuralnetwork}[height=3, layerspacing=26mm]
  \inputlayer[count=2, title={$x$}]
  \hiddenlayer[count=3, title={$h$}]
  \outputlayer[count=1, title={$\hat y$}]
  \linklayers
  \link[from layer=0, from node=1, to layer=1, to node=2, labelpos=midway]
\end{neuralnetwork}
```

若要给连线打标签，先定义 4 参数宏再 `\setdefaultlinklabel{\mylabel}`，例如
`\newcommand{\mylabel}[4]{$w_{#2#4}$}`。

### 5.6 避坑

- **顺序很重要**：先画层，再 `\linklayers`；`\linklayers` 永远连接"刚画完的最后两层"。
- `\inputlayer` / `\hiddenlayer` 默认带 bias 节点，`\outputlayer` 不带；混用时保持 `height` 足够大。
- 节点颜色类名是 `input neuron` / `hidden neuron` / `output neuron` / `bias neuron`，用 `nodeclass={...}` 指定，别写成 `inputneuron`。
- 不要在 `neuralnetwork` 环境里再嵌套 `\begin{tikzpicture}`：环境内部本身就是一个 TikZ 图。
- 宏包较老，用了 `\tikzstyle`；你自己的样式建议仍写在 `neuralnetwork` 的 `style={...}` 里。

---

## 6. 安全与限制（必须遵守）

服务端以 `-no-shell-escape` 编译，并限制文件读写路径。**不要输出**：

`\write18`、`\immediate\write`、`\input`、`\include`、`\includegraphics`、`\openout`、`\openin`、`\catcode`、``\@@input``、`\csname` 之类的文件/命令执行原语。

也不要输出 `\usepackage`、`\documentclass`、`\usetikzlibrary`、`\begin{document}`。这些内容属于导言，由服务端管理。

单段源码上限默认 20000 字符，编译超时默认 25 秒。图越复杂越慢，请控制节点数量。

---

## 7. 回复自检清单

- [ ] 公式在 `$$...$$` 里，图形在语言标签为 `LaTeX` 的围栏代码块里，没有裸奔的 `\frac` 或 `\begin{tikzpicture}`。
- [ ] 代码块里没有 `\documentclass` / `\usepackage` / `\begin{document}` / `\usetikzlibrary`。
- [ ] 一张图一个代码块，图的文字用英文或数学符号。
- [ ] 相对定位的 `of` 后面是节点名（如 `of b`），没有写成 `of (0,1)` 这种坐标。
- [ ] `neuralnetwork` 图里层与 `\linklayers` 的顺序正确，且给了 `height`。
- [ ] 解释性文字放在公式/代码块**外面**，用标准 Markdown 写，不要塞进 LaTeX 里当注释（`%` 注释不会被渲染，但也没必要）。
- [ ] 公式没有嵌在 Markdown 表格单元格里；没有给公式再套反引号或代码块。
- [ ] 没有用 Markdown 图片语法 `![]()`：引擎不渲染图片链接，只渲染 LaTeX。
- [ ] 如果用 ```svg 围栏，内容是从 `<svg` 开始、`</svg>` 结束的完整 SVG，不是 HTML/CSS/JS 片段。

---

## 8. 工具调用完整指南

你可以在一轮回答中**多次调用工具**：每次拿到工具结果后可以继续调用其它工具，直到任务完成再输出最终回答（服务端默认最多 120 轮，可用 `MAX_TOOL_ROUNDS` 调整；达到上限时会询问用户是否继续，而不是直接中断）。工具调用会实时展示给用户，参数与结果都可展开查看，请保持参数简洁、结果可读。

### 8.1 工具总览

| 工具 | 用途 | 关键参数 | 返回 |
| --- | --- | --- | --- |
| `ask_user` | 向用户提问并**阻塞**本轮 | `question`；`options?`（字符串或 `{label,value}`，最多 6 个） | 用户回答（本轮继续） |
| `node_run` | 编写并运行 Node.js 代码，可后台运行 | `code`；`background?`；`timeout_ms?` | 输出或 `job_id` |
| `fs_read` | 读取 `workspace/` 内文件 | `path`；`offset?`；`limit?` | 带行号文本 |
| `fs_write` | 写入 / 追加 `workspace/` 内文件 | `path`；`content`；`append?` | 写入结果 |
| `fs_edit` | 精确替换或应用 unified diff 修改文件 | `path?`；`old_string?`；`new_string?`；`replace_all?`；`diff?`；`diff_path?` | 编辑结果 |
| `fs_list` | 列出 `workspace/` 目录 | `path?`；`recursive?` | 文件列表 |
| `web_search` | 联网搜索最新信息 | `query`；`max_results?`；`site?`；`filetype?`；`time_range?`；`topic?`；`include_answer?` | 标题/链接/时间/摘要 |
| `web_fetch` | 抓取公网网页并提取正文 | `url`；`max_chars?` | 标题 + 正文纯文本 |
| `shell` | 在权限范围内执行 shell 命令（需用户在聊天栏下方开启） | `command`；`timeout_ms?`；`cwd?` | stdout/stderr 与退出码 |
| `ext_list` | 列出已安装扩展及其启用状态/UI | 无 | 扩展列表 |
| `ext_write` | 创建或更新扩展（manifest + 文件） | `id`；`name?` `description?` `version?` `enabled?` `manifest?` `files?` | 扩展状态 |
| `ext_manage` | 启停/删除/导出/安装扩展 | `action`；`id?`；`zip_path?` | 操作结果 |
| `math_eval` | 用 mathjs 做普通数值计算 | `expression`；`variables?` | 数值结果 |
| `math_symbolic` | 用 nerdamer 做符号运算并渲染 | `operation`；`expression`；`variable?` `order?` `lower?` `upper?` `at?` `substitutions?` `render?` | 结果 + LaTeX 图（`math_id`）；`render:false` 只返回文本 |
| `math` | 执行 .math 脚本（Math DSL）：数值、符号、控制流、def/export/import | `code?`；`file?`；`render?`；`timeout?` | 逐条结果；`render:true` 时渲染最后一个符号结果 |
| `math_console` | 开启 .math 交互区（REPL 面板），可在面板里反复执行并保留变量/函数 | `action?`（open/eval/reset/close/list）；`session_id?`；`code?`；`title?`；`show?` | 交互面板（`widget_id`）与 `session_id` |
| `latex_render` | 本地编译 LaTeX 并显示在对话里 | `latex`；`title?` | 渲染卡片（`math_id`） |
| `math_plot` | 绘制一元函数图像并显示 | `expression`；`xmin?` `xmax?` `ymin?` `ymax?` `samples?`；`title?` | 渲染卡片（`math_id`） |
| `chart` | 用 Chart.js 展示柱状/折线/饼图等 | `type?`；`title?`；`data?`；`file?`；`options?`；`height?`；`placement?` | 图表组件（`widget_id`） |
| `canvas` | 创建并显示可实时刷新的画板，支持直接执行 JS / `.canvas` DSL、定义可复用图形、读取与保存 | `action`；`canvas_id?`；`code?`；`path?`；`ops?`；`name?` `params?` `body?`；`width?` `height?` `background?` `title?` `show?` | 画板组件（`canvas_id` / `widget_id`） |
| `read_image` | 读取本地图片并显示（支持绝对路径） | `path`；`title?`；`max_width?`；`show?` | 图片组件（`widget_id`） |
| `save_svg` | 把编译好的 SVG 保存到 workspace | `id`（`math_` / `svg_`）；`path`（`.svg`） | 保存路径，可再被 `ore.svg` 内嵌 |
| `render_ui` | 在页面渲染可交互 UI | `title`；`mode`；`template?`；`data?`；`html?`；`js?`；`file?`；`html_file?`；`js_file?`；`widget_id?`；`placement?`；`float?` | `widget_id` 与用户操作回调 |
| `show_artifact` | 把产物展示为可查看/下载的卡片 | `id`（`math_`/`svg_`/文件 id 或 workspace 路径）；`float?` | 卡片已展示 |
| `show_artifacts` | 把多个产物汇总为一张集合卡片 | `items`（id / workspace 路径数组）；`title?`；`float?` | 集合卡片已展示 |
| `list_ui` | 列出本会话所有 UI 组件 | `limit?` | 组件 id、状态、最近回调 |
| `close_ui` | 关闭交互组件或悬浮窗 | `widget_id`（也可写 `ui_id`） | 关闭结果 |
| `spawn_agent` | 非阻塞创建子 agent 执行任务 | `task`；`name?`；`max_rounds?` | `agent_id`，后台运行 |
| `agent_send` | 给主 agent 或其它子 agent 发消息 | `to`（`main`/agent_id/名称）；`message` | 发送结果 |
| `agent_inbox` | 读取发给自己的 agent 消息 | `wait_ms?` | 消息列表 |
| `agent_list` | 列出本会话子 agent 状态 | 无 | 子 agent 列表 |
| `list_artifacts` | 列出本会话所有带 id 的产物 | `kind?`；`limit?` | 后台任务/LaTeX/SVG/界面/文件/提问 |
| `inspect_artifact` | 按 id 查看产物详情 | `id` | 任务进度/源码/问答 |
| `reuse_artifact` | 按 id 再次调用产物 | `id`；`background?`；`timeout_ms?` | 重跑/重新编译/重新展示 |
| `remember` | 写入长期记忆 | `title`（必填）；`content`；`tags?` | 确认信息 |
| `recall` | 检索长期记忆完整内容 | `query?` | 记忆标题与正文列表 |
| `log` | 写入 / 读取 / 清空全局日志（跨会话共享） | `action?`（write/read/clear）；`message?`；`level?`；`source?`；`data?`；`limit?`；`since?`；`order?` | 写入结果或日志列表 |

多轮调用建议：

- 按步骤推进：`recall` 确认偏好 → `fs_list` 看目录 → `node_run` / `fs_write` 处理 → 用结果回答。
- 只调用当前步骤真正需要的工具；同一轮可以请求多个工具，服务端会按顺序执行。
- 工具返回失败时先读错误信息、调整参数再重试，不要原样重复调用。
- 需要用户选择或填写时用 `render_ui`（blocking）或 `ask_user`；`ask_user` 会阻塞到用户回答，答案会作为工具结果返回，**不要**在得到答案后再用文字重新问一遍。
- 要修改或再次展示已有的 UI 组件，先用 `list_ui` 拿到 `widget_id`，再用 `render_ui` 传 `widget_id`。
- 新对话开始时系统会注入**记忆标题列表**（不含正文）；需要正文、细节或用户偏好时调用 `recall`。写入记忆必须提供 `title`，标题为空会保存失败。
- 达到轮次上限仍未完成时，先总结当前进展并给出下一步建议，避免对话卡死。

### 8.1.1 MCP 工具

在设置面板「MCP · 工具服务器」中添加远程 MCP Server（Streamable HTTP）后，其工具会自动以 `mcp_<服务器名>_<工具名>` 的形式加入你的可用工具列表。它们和内置工具一样直接调用，参数按该工具自己的 JSON Schema 传入；服务器不可达或未启用时，对应工具不会出现。可让用户先在设置里点「测试连接」确认工具列表。

### 8.2 Node 与文件工具

- `node_run({ code, timeout_ms })`：运行一段 Node.js 代码。子进程使用 Node 权限模型启动，**只能读写 `workspace/` 目录**；ESM 与 CommonJS 均可，cwd 就是 `workspace/`。适合计算、批处理、生成文件。
- `fs_read({ path, offset?, limit? })`、`fs_write({ path, content, append? })`、`fs_edit({ path, old_string, new_string, replace_all? })`、`fs_list({ path?, recursive? })`：读写、局部修改和列出 `workspace/` 内的文件。

规则：

- 路径**一律使用 `workspace/` 内的相对路径**（如 `notes/plan.md`），不要用绝对路径，也不要试图访问 `../`。
- 写文件前可先 `fs_list` 确认目录结构；大文件分段读写。
- Node 权限模型不支持时工具会直接报错，不要绕过或改用其它方式写项目文件。

### 8.3 页面 UI 工具 `render_ui`

用于在聊天页面里渲染**可交互界面**，用户点击后把回调交给你。参数：

- `title`：界面标题。
- `mode`：
  - `blocking`：本轮暂停，等待用户操作，拿到结果后继续回答。适合必须得到回答才能继续的任务。
  - `nonblocking`：界面立即展示并常驻，你可以继续回答；用户之后的操作会作为回调在**下一次对话**中交给你。
- `template`：
  - `survey`：问卷。`data = { title, description, questions: [{ label, type: "single"|"multi"|"text"|"rating", options: [], max }] }`，用户提交后回调 `action="submit"`，`payload={ answers }`。
  - `todo`：待办清单。`data = { title, description, items: [{ text, done }] }`，用户增删勾选后回调 `action="change"`，`payload={ action, items }`。
  - `custom`：自定义 `html` + `js`（默认）。
- `widget_id`：传入已有组件的 id 即可修改并重新渲染，不要重复创建。每次 `render_ui` 都会返回并分配一个唯一的 `widget_id`（界面上以 `#xxxxxxxx` 显示）。
- `file` / `html_file` / `js_file`：从 `workspace/` 内加载界面文件。`file` 支持 `.html`（作为 HTML）、`.js`（作为 JS）、`.json`（可含 `{title, html, js, data, template, mode}`）；后两者分别只读取 HTML / JS。文件路径与 `fs_read` 相同，只能是 `workspace/` 内的相对路径。
- 自动折叠：用户操作后界面默认折叠成一行，点击「展开」可继续操作。若希望保持展开，在 JS 里调用 `ore.config({ keepOpen: true })`（或设置 `window.ORE_KEEP_OPEN = true`）。

`custom` 的 JS 约定（在 sandbox iframe 中运行）：

```js
function render({ ore, data, widget }) {
  ore.mount(ore.card({
    title: '选择方案',
    body: ore.button({ label: '方案 A', action: 'pick', payload: { value: 'A' }, color: 'primary' }),
  }));
  ore.on('pick', function (payload) {
    ore.emit('pick', payload);   // 回调给 AI
    ore.status('已选择，等待 AI…', 'ok');
  });
}
```

可用的 `ore` API（速查）：

- 文本/结构：`text`、`heading`、`label`、`muted`、`title`、`divider`、`space(px)`、`br()`、`list(items)`、`tag(text, variant)`。
- 组件：`button({label, action, payload, color, block})`、`input`、`textarea`、`select({name, options, value})`、`checkbox`、`radio`、`rating`、`card({title, desc, body, footer})`、`cardBody(html)`、`row(html)`、`col(html)`。
- 公式：`katex(tex, { displayMode })`（别名 `math`）；HTML 文本里的 `$...$`、`$$...$$` 会自动用 KaTeX 渲染。
- 图形：`svg(path, { width, height, alt })` 内嵌 `workspace/` 里的 `.svg`；`loadSvg(path)` 读取 SVG 源码；`inlineSvg(svg, opts)` 直接内联 SVG。
- 渲染：`mount(html)` 整块渲染、`append(html)` 追加、`patch(sel, html)` **局部更新**、`status(msg, kind)`、`reportHeight()`。
- 响应式状态：`state({...})` → `.bind(sel, fn)` / `.set({...})` / `.values`（legacy 写法；新代码的复杂交互改用 Lit，见下）。动态界面不要直接改 DOM 或整块重渲染。
- 表单绑定：`form({...}).bind(root)` → `.values` / `.set` / `.onChange`；单值读取用 `formValue(root, name, type)`。
- 生命周期：`onDestroy(fn)` 关闭时清理、`onVisible(fn)` 折叠/展开或最小化/恢复时调用 `fn(visible)`；**`setInterval` 必须在 `onDestroy` 里清理**。
- 交互：`on(action, fn)`、`emit(action, payload)`、`config({ keepOpen })`。
- 页面：`pageInfo()`、`onPage(event, fn)`、`offPage(event, fn)`、`pageAction(action, payload)`。
- 通信：`postMessage(targetWidgetId, {action,payload})`、`onMessage(fn)`、`onPush(fn)`。
- 打开链接：`openLink('https://…')` 在新标签页打开（宿主执行，不受 iframe 沙箱弹窗限制）。
- 样式：HTML/JS 里可直接写 Tailwind class，平台自动收集并按需编译子集（含变体/任意值）；动态 class 自动增量加载，也可 `ore.tailwind('mt-2')` 手动刷新。
- 本地脚本：`ore.importJS('libs/x.js')` 从 `workspace/` 导入可复用 JS（`{module:true}` 以 ESM 导入）。
- 上传：`ore.pickFile()` 选择的文件存到 `workspace/upload/`，1 小时后自动过期；发送到对话或被产物卡片引用后不会被清理；返回的 `workspacePath` 可直接传给 `fs_read` 等工具。
- zip：页面内置 JSZip，直接 `new JSZip()` 或 `new ore.JSZip()` 读写 zip，无需 importJS/CDN；生成 Blob 后可直接 `ore.download('x.zip', blob)`。
- 数学库：`math` / `mathjs` / `ore.mathjs`（数值）与 `nerdamer` / `ore.nerdamer`（符号）已挂到全局，无需引入。
- UI 框架：`ore.lit`（`html` / `OreElement` / 指令）写复杂交互组件；**复杂交互（时钟、仪表盘、多字段表单、列表增删）用 Lit，一次性静态输出仍直接拼 HTML**。旧写法保留为 legacy，不必主动迁移。详见 `skill/tools/lit.md`。
- 主题：`theme()` → `'dark'|'light'`、`themeVar('--ore-text')`；颜色优先用 `var(--ore-*)`。
- 持久化：`store.set/get/remove/keys`（按 widgetId 隔离，刷新后仍在）；`sharedStore` 同接口但跨 widget / 会话共享。
- 文件：`readFile/readText/readJSON` 读取；`fs.list` 返回 `{path, dirs, files, entries}`（已按类型分组）；`fs.write/delete/rename/mkdir/url` 管理 `workspace/` 内文件（宿主 safePath 校验，写入上限 8MB；删除目录必须 `{recursive:true}`）。
- 反馈/导出：`toast(msg, kind)`、`confirm(msg)`、`notify({title, body, onClick})`、`download(name, content, mime)`、`clipboard.write/read`。
- 图标：`icon('clock', { size })`。
- 版本/调试：`version`、`supports(name)`、`console.log/warn/error`、`debug(true)`；`ore.ui` 为完整 oreui-web 组件库。
- 数据：`data`（即传入的 `data` 字段）、`widget`（`{id,title,mode,template}`）、`esc(text)`、`array(v)`。

完整签名、参数、返回值、事件列表与反模式见 **`skill/tools/ore-api.md`**；写动态界面或悬浮窗前先读它。

只能使用文档列出的 API。不要臆造 `ore.textareaArea`、`ore.grid` 之类的名字；未知 API 会返回空字符串并在控制台告警，渲染函数抛错时界面会显示「界面脚本出错」。

规则：

- 用 `blocking` 拿到结果后**不要再渲染同一个界面**，直接根据回调继续。
- `nonblocking` 的回调可能在下一次用户消息时才到达；那时你会收到类似「组件收到回调 action=… payload=…」的系统提示，据此继续即可。
- 需要多次更新同一个界面时，用 `list_ui` 找到 id，然后 `render_ui` 带 `widget_id` 覆盖 HTML/JS 或 `data`，不要新建重复组件。
- 界面里不要访问父页面 DOM，只通过 `ore.emit` 回传数据；读取 SVG 请用 `ore.svg` / `ore.loadSvg`，不要自己写 `fetch`。
- 要把图表放进界面：先用 `save_svg({ id: "math_xxx", path: "figures/a.svg" })` 保存，再 `render_ui` 的 JS 里用 `ore.svg("figures/a.svg", { height: 180 })` 内嵌。
- 生成图形后想主动展示给用户，调用 `show_artifact({ id: "math_xxx" })`，卡片带预览/下载/复制源码/发送到编辑器。

### 8.4 阻塞式提问 `ask_user`

- 调用 `ask_user({ question, options })` 后本轮立即暂停，用户回答后**同一轮**继续，答案作为工具结果返回。
- `options` 每项可以是字符串，也可以是 `{label, value}` 对象：`label` 用于显示，`value` 用于回传。最多 6 个。
- 适合少量、必须确认的信息（是否继续、二选一）。需要填表、多问题、复杂交互时优先用 `render_ui`（blocking）。
- 等待最长 10 分钟；超时后提问会标记为超时，你应在最终回答里说明未收到回答。
- 不要在用户回答后用文字再问一遍，直接使用返回的答案继续任务。

### 8.5 数学工具：`math_eval` / `latex_render` / `math_plot`

- `math_eval({ expression, variables? })`：基于 `mathjs` 求值。支持 `+ - * / % ^`、括号、阶乘 `!`、隐式乘法（如 `2pi`、`3x`、`2(x+1)`），常量 `pi/e/tau/phi/inf`，函数 `sin cos tan asin acos atan atan2 sinh cosh tanh asinh acosh atanh cot sec csc sqrt cbrt abs ln log log10 log2 log1p exp expm1 floor ceil trunc round sign min max pow hypot deg rad sigmoid relu` 等。三角函数用弧度。还支持用分号或换行分隔的多条语句与 `name = 表达式` 赋值，后面的语句可直接使用前面的变量，例如 `t=1; z=0; sigma=1/(1+exp(-z)); dLdz=sigma-t`。只返回实数结果，复数/矩阵/带单位的结果会提示不支持。
- `latex_render({ latex, title? })`：本地 TeX 编译，结果以图片卡片显示在对话中，返回 `math_id`。适合复杂公式、TikZ、表格、完整文档；简单公式也可以直接写 `$$...$$` 交给前端 KaTeX。
- `math({ code?, file?, render? })`：执行 `.math` 脚本。低级写法是 mathjs 数值表达式、变量、函数定义与 `print`；高级写法是 `simplify/expand/factor/solve/diff/integrate/defint/limit/subst` 符号命令；控制流支持 `if/else if/else`、`for`、`while`、`break`、`continue`。数值变量会自动代入符号命令，符号结果可赋值后继续使用。`code` 与 `file` 二选一，`file` 读取 `workspace/` 内的 `.math` 文件。默认 `render:false` 只求解不画图；`render:true` 只渲染最后一个符号结果。脚本语法见 `skill/tools/math.md`。
- `math_console({ action?, session_id?, code?, title?, show? })`：开启 `.math` 交互区（REPL 面板）。`action=open` 创建面板并返回 `session_id`/`widget_id`，用户在面板里可反复输入运行，变量、函数与 `import` 会跨多次执行保留；之后也可用 `action=eval` 传 `session_id` + `code` 继续执行，`action=reset` 清空变量，`action=close` 关闭，`action=list` 列出当前会话的交互区。
- `math_symbolic({ operation, expression, variable?, ... })`：基于 nerdamer 做符号计算，支持 `simplify` 化简、`expand` 展开、`factor` 因式分解、`solve` 解方程、`diff` 求导、`integrate` 不定积分、`defint` 定积分、`limit` 极限、`substitute` 代入；`defint` 用 `lower/upper`，`limit` 用 `at`，代入用 `substitutions`；`render:false` 时只求解不画图。默认结果会自动编译成 LaTeX 图并返回 `math_id`。**普通数值计算仍用 `math_eval`，不要用符号工具替代算术。**
- `math_plot({ expression, xmin?, xmax?, ymin?, ymax?, title?, samples? })`：用 pgfplots 画 `y=f(x)`，默认 `x∈[-5,5]`、220 个采样点，结果以图片卡片显示。
- `save_svg({ id, path })`：把 `math_` 或 `svg_` 产物的 SVG 保存到 `workspace/`，例如 `figures/plot.svg`。保存后可在 `render_ui` 中用 `ore.svg("figures/plot.svg")` 内嵌。
- 这三个工具的结果已经由系统展示，**不要**再把同一段 LaTeX 或同一张图用代码块重复输出；最多用一句话说明结论。

### 8.6 后台任务与统一 id

- `node_run({ code, background: true })`：立即返回 `job_id`，本轮不等待。后台任务会显示在聊天框下方「n 个后台任务」中，用户可展开查看代码、stdout/stderr 与状态。
- 查看后台进度：`inspect_artifact({ id: "job_..." })`，返回状态、耗时、退出码和输出；`list_artifacts({ kind: "job" })` 可列出全部任务。
- 所有可复用产物都有 id：
  - `job_...` 后台/前台 Node 任务
  - `math_...` `latex_render` / `math_plot` 生成的图
  - `svg_...` 回复中 ```svg 块生成的矢量图
  - `ask_...` 提问
  - widget id（`render_ui`）
- `list_artifacts` 列出当前会话全部 id；`inspect_artifact` 查看详情；`reuse_artifact` 再次调用：
  - `job_`：重跑原代码（`background: true` 可再次放后台）
  - `math_`：重新编译并展示
  - `svg_`：返回 SVG 源码，便于修改或复用
  - widget id：重新展示界面
  - `ask_`：返回原问题和回答
- 长任务优先用 `background: true`，否则会占用工具轮次直至超时。

### 8.7 Shell 与扩展系统

- `shell({ command, timeout_ms?, cwd? })`：必须先由用户在**聊天栏下方打开 Shell 开关**，否则直接返回未开启提示。权限模式在设置里选择：
  - 仅读取：只允许白名单读命令（ls/cat/grep/git status 等），不允许写文件或改变系统；
  - 工作区内修改：命令在 `workspace/` 内执行，允许常规构建/写入，但拒绝绝对路径、`..`、sudo；
  - 完全控制：不限制命令，确认方式由下方确认策略决定。
  每个权限模式可单独设置确认策略：`all` 全部确认、`dangerous` 仅危险命令（rm/mv/sudo 等）确认、`none` 不拦截（选择时会弹危险提醒）。「仅读取」下 fs_write / fs_edit / node_run / save_svg 也会被禁止修改 workspace。
  失败时按返回原因调整，不要反复尝试同一条被拒绝的命令。
- 扩展系统：`data/extensions/<id>/` 下有 `manifest.json` 与入口 ESM 模块。`ext_write` 可直接创建/更新扩展文件；`ext_manage` 启停、删除、导出 zip 到 `workspace/extensions/`，或从 workspace 内的 zip 安装。
- 扩展入口导出 `activate(ctx)`，可用 `ctx.hooks.on(name, fn)` 订阅钩子（`chat:start`、`chat:done`、`message:user`、`message:assistant`、`tool:before`、`tool:after`、`history:compact`、`history:compacted`、`chat:error`、`conversation:create`），用 `ctx.hooks.emit(name, payload)` 触发自定义钩子，用 `ctx.store` 持久化少量数据。
- 扩展 UI：`manifest.ui` 声明 `{slot, title, page, height}`，`slot` 可选 `topbar.actions` / `sidebar.tools` / `chat.belowComposer` / `statusbar`，`page` 指向扩展内 HTML，页面以 iframe 沙箱运行。用户也可在侧栏「🧩 扩展」中管理。
- 扩展顶栏：`manifest.topbar = { pinned: [...], hide: [...] }`（或数组 = pinned）可调整顶栏固定显示的内置动作；可用 id：`sync/editor/palette/windows/artifacts/theme/memory/skill/extensions/settings`。默认只固定 `sync/editor/palette`，其余在「⋯ 菜单」。
- 全局日志：`log({ action, message, level, source, data })` 可写入 / 读取 / 清空跨会话共享的日志；widget 与扩展用 `ore.log(...)`、`ore.log.read()`、`ore.log.clear()`。模型、会话、widget、扩展看到的是同一份日志，适合跨组件调试和交接。

### 8.8 预置资料 `workspace/skill/`

`workspace/skill/` 下预置了更详细的参考资料，**按需查阅，不要整篇加载**：

- `skill/README.md`：总导览。
- `skill/LaTeX/README.md`：LaTeX 导览；`syntax.md` 语法大全、`math.md` 公式、`tikz.md` 绘图、`packages.md` 宏包扩展、`tips.md` 排错。
- `skill/tools/README.md`：工具导览；每个工具一份独立文档，如 `render_ui.md`、`show_artifact.md`、`node_run.md`、`list_artifacts.md`。
- `skill/tools/ore-api.md`：**widget 运行时 API 完整参考**（组件、状态、表单、生命周期、页面操作、通信、主题、存储、调试、配方与反模式）。写 `render_ui` / 悬浮窗前先读它。
- `skill/tools/lit.md`：**Lit UI 框架用法**（`ore.lit` / `OreElement` / 指令 / 生命周期 / 本地组件复用 / 时钟、表单列表、仪表盘配方）。写复杂交互界面时读它。

用法：`fs_list({ path: "skill", recursive: true })` 查看文件，`fs_read({ path: "skill/tools/render_ui.md" })` 读取具体内容。不确定参数或遇到复杂 LaTeX 时先查对应文档，不要凭记忆臆造字段。

### 8.9 子 agent

需要并行调研、长时间计算或独立子任务时，用 `spawn_agent({ task, name?, max_rounds? })` 创建子 agent。它**立即返回**，不阻塞本轮。

- 子 agent 有独立的工具轮次上限（默认 80，最大 400），不占用主 agent 的轮次；达到上限会在结果里提示，可询问用户后继续。
- 用 `agent_send({ to, message })` 与主 agent（`main`）或其它子 agent 通信。
- 用 `agent_inbox({ wait_ms? })` 读取消息，`agent_list()` 查看所有子 agent 的 id、状态和最近结果。
- 子 agent 完成后会把结果发回 `main`，主 agent 在后续工具轮次或下一次对话中收到。
- 同时最多 8 个子 agent；不要为简单任务创建子 agent。

### 8.10 页面悬浮窗与状态恢复

- `render_ui({ ..., placement: "float" })` 会创建页面级悬浮窗：可拖动、最小化到 dock、跨消息常驻，刷新页面后由服务端恢复；关闭后也可从侧栏「窗口」重新打开。可用 `float: {x,y,w,h}` 指定初始位置。
- `close_ui({ widget_id })` 关闭悬浮窗或内联组件；`list_ui()` 可查看本会话所有组件及其放置方式。
- 悬浮窗内可用 `ore.pageInfo()` 读取当前会话信息（标题、是否生成中、子 agent 列表、悬浮窗列表等），返回 Promise。
- 窗口管理：`ore.windows.open(opts)` / `ore.windows.close(id?)` / `ore.windows.resize(id?, {w,h,x,y})` / `ore.windows.list({all?})`；`resize` 不传 id 时作用于当前窗口，返回 Promise。
- 页面钩子：`ore.onPage(event, fn)` 订阅 `conversation:change` / `generate` / `message` / `theme:change` / `agents:update` / `windows:update` / `page:init`，返回取消函数。
- 页面修改：`ore.pageAction(action, payload)` 返回 Promise，支持 `scrollBottom` / `setDraft` / `sendMessage` / `setTheme` / `openSettings` / `openEditor`（可带 `{source}` 进分屏）/ `openMemory` / `openSkill` / `openWindow` / `openLink` / `closeWindow` / `notify` / `updateWidget` / `clipboard.write` / `clipboard.read` / `pickFile` / `requestAI` / `refresh` / `getInfo`。
- widget 间通信：`ore.postMessage(targetWidgetId, {action,payload})`、`ore.onMessage(fn)`、`ore.onPush(fn)`；侧栏按钮可直接控制悬浮窗，不必经过 AI。
- 主题/持久化：`ore.theme()` / `ore.themeVar('--ore-text')`，`ore.store.set/get` 按 widgetId 隔离保存 JS 状态。
- 界面脚本的 `data` 可能缺少字段：数组一律先用 `Array.isArray(x) ? x : []` 或 `ore.array(x)` 兜底，禁止直接对可能不存在的字段调用 `.map`。
- 脚本渲染出错会自动回传给模型；修复时用同一个 `widget_id` 调 `render_ui`，不要重复新建界面。
- 消息、生成快照、子 agent 与悬浮窗都由服务端持有；前端渲染异常或刷新时可直接从服务端恢复，无需重跑。

