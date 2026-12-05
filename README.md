# AI LaTeX Studio

基于 AI 的 LaTeX 展示引擎：**React + Showdown + Ore UI 前端** + Node.js/Express 后端。支持 TikZ / neuralnetwork 图形编译为 SVG、多轮对话持久化、自定义任意 OpenAI 格式网关，并自动把回复里的 `$$...$$` 和语言标签为 `LaTeX` 的围栏代码块渲染出来；其余 Markdown 交给 Showdown。

`skill.md` 既是给 AI 看的 TikZ / neuralnetwork / LaTeX 写作规范，也会被服务端**自动注入为 system prompt**，让模型输出天然符合渲染契约。

---

## 快速开始

```bash
unzip ai-latex-studio.zip
cd ai-latex-studio
./setup.sh          # 一键：检查 Node/npm → npm install → vite build → 生成 .env → 冒烟测试（TeX 已内置）
# 编辑 .env 填入 OPENAI_API_KEY（或在网页右上角「设置」里填）
./start.sh          # 打开 http://localhost:3000
```

`./setup.sh --start` 配置完直接启动。TeX 引擎已由 npm 依赖内置，无需再安装系统 TeX Live；如需跳过系统 TeX 探测，可用 `SKIP_TEX_INSTALL=1 ./setup.sh`。

开发模式（前端热更新，需先启动后端）：

```bash
npm start           # 终端 A：API 服务 :3000
npm run dev         # 终端 B：Vite :5173，/api 自动代理到 3000
```

> TeX 引擎已通过 npm 依赖 **node-tectonic** 内置（原生二进制随 optionalDependencies 安装），无需系统 TeX Live。Tectonic 首次编译某张图时会按需下载所需宏包并缓存，之后离线可用；若完全无法联网，公式仍由 KaTeX 正常渲染，图形块会降级为源码 + 提示，不会空白或崩溃。系统若已安装 latex/pdflatex，会优先使用系统引擎。

---

## 功能

| 能力 | 说明 |
| --- | --- |
| React 前端 | Vite 构建，SPA fallback 由 Express 提供；组件化消息流、抽屉、弹窗 |
| 手动编辑器 | 顶栏「✎ 编辑器」打开全屏编辑区：左侧写 LaTeX，右侧编译为 SVG；支持示例、`Ctrl/⌘ + Enter` 编译、下载 SVG |
| Markdown | **Showdown**（GitHub flavor）渲染「剩下的」文本：标题 / 列表 / 表格 / 任务列表 / 引用 / 代码块 / 链接 |
| 白日 / 黑夜 | 顶栏一键切换，`data-theme` + CSS 变量双主题，localStorage 记忆，首次跟随系统偏好 |
| Ore UI | 采用 npm 包 **oreui-web**（Lit Web Components，MPL-2.0）的 `ore-button` / `ore-switch` / `ore-tag` / `ore-spinner` / `ore-divider`，并按 Ore UI 视觉语言定制方块按钮、实体阴影、石板底色与绿/蓝强调色 |
| 公式渲染 | `$$...$$`、`\[...\]`、`\(...\)` 由打包进前端的 KaTeX 渲染，`throwOnError:false` 不炸页 |
| 图形渲染 | `LaTeX` / `tex` / `tikz` / `neuralnetwork` 围栏块 → 服务端 TeX 编译 → SVG 矢量图 |
| TikZ | 预加载 12 个常用库 + pgfplots，`standalone` 自动裁剪 |
| neuralnetwork | 官方 `neuralnetwork.sty` **随项目内置**，不依赖系统宏包安装 |
| AI 调用 | 任何 OpenAI `/chat/completions` 兼容网关；SSE 流式 / 非流式；baseURL / key / model / temperature 运行时可改 |
| 多轮对话 | 服务端保存完整 messages，会话可新建 / 切换 / 重命名 / 删除，落盘 `data/db.json` |
| 持久化 | 会话 JSON + SVG 编译缓存 `cache/`，同一段 LaTeX 只编译一次 |
| 自定义导言 | 编辑 `tex/preamble.tex` 追加宏包、`\tikzset`、CJK 支持等，改动自动使缓存失效 |
| 规范注入 | `skill.md` 自动作为 system prompt，模型无需额外提示就会用正确的包裹格式 |

---

## 目录结构

```
ai-latex-studio/
├── package.json
├── vite.config.js           # React 插件 + dev 代理 + dist 输出
├── index.html               # Vite 入口
├── .env.example             # 配置模板（setup.sh 自动生成 .env）
├── skill.md                 # ★ AI 写作与渲染契约（同时作为 system prompt）
├── setup.sh                 # ★ 一键配置
├── start.sh                 # 启动（缺 dist 时自动 build）
├── README.md
├── src/
│   ├── client/              # React 前端
│   │   ├── main.jsx         # 注册 oreui-web、KaTeX CSS、主题初始化
│   │   ├── App.jsx          # 会话 / 流式对话 / 主题 / 面板编排
│   │   ├── api.js           # REST + SSE 客户端
│   │   ├── markdown.js      # Showdown + KaTeX + HTML 消毒
│   │   ├── styles.css       # Ore UI 双主题皮肤
│   │   └── components/
│   │       ├── Ore.jsx             # oreui-web Web Components 的 React 封装
│   │       ├── Message.jsx         # 块渲染、公式、图卡（复制/重编译/下载 SVG）
│   │       └── SettingsDrawer.jsx  # 设置抽屉 + skill.md 查看器
│   ├── config.js            # .env + data/settings.json 配置层
│   ├── store.js             # JSON 文件持久化（原子写）
│   ├── ai.js                # OpenAI 格式调用 + SSE 流式解析
│   ├── render.js            # 块解析 / TeX 编译 / SVG 缓存 / 安全限制
│   └── server.js            # Express 路由 + 静态 dist + SPA fallback
├── dist/                    # npm run build 产物（.gitignore 忽略）
├── tex/
│   ├── neuralnetwork.sty    # 官方宏包（GPL-2.0）
│   ├── preamble.tex         # 自定义导言扩展点
│   ├── UPSTREAM-README.txt
│   └── LICENSE-NEURALNETWORK.txt
├── data/                    # 运行时生成：db.json、settings.json
└── cache/                   # 运行时生成：SVG 编译缓存；cache/tex/ 为 Tectonic 宏包缓存
```

---

## 前端设计要点

### 先切块，再跑 Showdown

**不能**把整条 AI 回复直接丢给 Showdown：Markdown 会转义 `\frac`、`_` 和 `^`，把公式毁掉。服务端先把消息切成四类块：

| 块类型 | 前端处理 |
| --- | --- |
| `text` | Showdown → HTML（再经轻量消毒：移除 script / on\* / javascript: 协议） |
| `math` | `katex.renderToString`（行间 / 行内） |
| `latex` | 图卡：SVG / KaTeX / 源码 / 错误日志 |
| `code` | 原样代码高亮块 |

流式输出期间显示纯文本 + `ore-spinner`，回复结束后才请求 `/api/render-message` 做完整排版，避免未闭合围栏把页面搞乱。

### Ore UI 集成

`oreui-web` 的组件是 **light DOM**（无 ShadowRoot），所以可以用普通 CSS 选择器覆盖；React 18 对自定义元素的属性/事件支持有限，因此 `src/client/components/Ore.jsx` 用 `ref + setAttribute + addEventListener` 做了薄封装，避免 `disabled="false"` 或 onClick 丢失。

主题通过 `src/client/styles.css` 里的 `--ui-*` 与 `--ore-*` 两套变量实现：`[data-theme="dark"]` 重定义石板底色、面板、边框与强调色，oreui-web 组件随之变色。

---

## 配置

### 1. `.env`（setup.sh 自动从 `.env.example` 复制）

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `3000` | 服务端口 |
| `OPENAI_BASE_URL` | `https://api.openai.com/v1` | OpenAI 格式网关地址 |
| `OPENAI_API_KEY` | 空 | API Key |
| `OPENAI_MODEL` | `gpt-4o-mini` | 模型名 |
| `OPENAI_TEMPERATURE` | `0.3` | 采样温度 |
| `TEX_DISABLE_SHELL_ESCAPE` | `true` | **强烈建议保持 true** |
| `TEX_TIMEOUT_MS` | `120000` | 单次编译超时（内置 Tectonic 冷启动较慢） |
| `TEX_MAX_SOURCE` | `20000` | 单段源码字符上限 |
| `INJECT_SKILL` | `true` | 是否注入 skill.md |

网页「设置」面板的修改写入 `data/settings.json`，**优先级高于 `.env`**，改完立即生效，无需重启。API Key 不会回显到前端。流式开关同样持久化。

### 2. 常见网关示例

| 服务 | Base URL | 备注 |
| --- | --- | --- |
| OpenAI | `https://api.openai.com/v1` | |
| DeepSeek | `https://api.deepseek.com` 或 `/v1` | 自动补 `/v1/chat/completions` |
| 通义千问 | `https://dashscope.aliyuncs.com/compatible-mode/v1` | |
| Moonshot | `https://api.moonshot.cn/v1` | |
| Ollama | `http://localhost:11434` | 本地模型，Key 可随便填非空值 |
| vLLM / one-api | `http://your-host:8000/v1` | |
| Azure OpenAI | 直接填完整的 `.../chat/completions?api-version=...` | 带 query 时请填完整地址 |

### 3. TeX 工具链（自动探测，优先顺序）

1. `latex` → `main.dvi` → `dvisvgm --exact --zoom=-1` → SVG（矢量质量最好）
2. `pdflatex` → `main.pdf` → `pdftocairo -svg` → SVG
3. `pdflatex` → `main.pdf` → `pdf2svg` → SVG
4. **系统 `tectonic`** → `main.pdf` → `pdftocairo -svg` / `pdf2svg` → SVG
5. **node-tectonic（默认内置）** → `main.pdf` → `pdftocairo -svg` / `pdf2svg` → SVG

前 4 项使用系统命令；没有系统 TeX 时会自动使用 npm 依赖里的 node-tectonic。Tectonic 首次编译会按需下载宏包，缓存放在项目的 `cache/tex/`。系统 TeX 与内置 Tectonic 都不存在时，服务照常启动，公式由 KaTeX 渲染、图形降级为源码。

**Termux（Android）用户**：不要用 npm 的 `node-tectonic-linux-x64`，它是 glibc 二进制，Termux 跑不起来。直接安装 Termux 官方包：

```bash
pkg install tectonic poppler   # poppler 提供 pdftocairo
```

如果提示 `tectonic` 包不可用（32 位 `android-arm` 常见），改用完整 TeX：

```bash
pkg install texlive poppler    # 提供 pdflatex + pdftocairo
```

安装后确认 `which tectonic` 指向 `$PREFIX/bin/tectonic`，而不是项目里的 `node_modules/.bin/tectonic`；项目已自动跳过 npm 的 tectonic 包装脚本，优先使用系统 `tectonic`。

项目内置了 `vendor/tectonic-bundle-cache.zip`（约 5 MB，Tectonic bundle v33，兼容 0.16/0.17），包含 TikZ、pgfplots、neuralnetwork 等本项目常用宏包。`./setup.sh` 会自动解压到 `cache/tex/Tectonic`；手动安装时执行：

```bash
unzip -o vendor/tectonic-bundle-cache.zip -d cache/tex/Tectonic
```

这样首次编译不再下载这些宏包；只有用到缓存之外的新宏包时才会联网。

---

## 渲染机制

```
AI 回复
  └─ 服务端正则切块：文本 / $$公式$$ / \[公式\] / LaTeX 围栏块 / 其它代码块
       ├─ 文本块    → React → Showdown → 消毒后的 HTML
       ├─ 公式块    → React → KaTeX
       ├─ LaTeX 块  → 含 \begin{tikzpicture} / \begin{neuralnetwork} / \draw / \node …
       │                → POST /api/render-message → 服务端包 standalone 文档
       │                → latex/pdflatex（-no-shell-escape）→ dvi/pdf → SVG
       │                → sha256(源码+导言+工具链) 缓存到 cache/
       └─ 纯公式块  → KaTeX display 模式
```

**降级策略**：没有 TeX 引擎时返回 `kind: unavailable`，前端显示源码卡片和明确提示，公式与 Markdown 不受影响。编译失败时展示源码 + 截断的 TeX 日志。

每张图卡片带「复制源码 / 重新编译 / 下载 SVG」按钮；「重新编译」会绕过前端缓存并让服务端强制重编译。

---

## skill.md

服务启动时读取 `skill.md`，拼进 system prompt（可用 `INJECT_SKILL=false` 关闭）。它包含：

- 输出契约：公式用 `$$`、图形用语言标签为 `LaTeX` 的围栏块、只写片段不写导言
- 预加载宏包与 TikZ 库清单
- TikZ 流程图、节点连线、坐标轴、样式写法与完整示例
- `neuralnetwork` 环境参数表、`\inputlayer` / `\hiddenlayer` / `\outputlayer` / `\linklayers` / `\link` / `\setdefaultnodetext` 用法与 4 个可编译示例
- Markdown 写法的边界（公式不要塞进表格单元格）、安全禁令与回复自检清单

网页顶栏的 **skill.md** 按钮可直接查看并复制；把它放进任意 Agent 的 Skill 目录也能使用（带 YAML frontmatter）。

---

## HTTP API

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/health` | 服务状态、前端构建情况、TeX 工具链、skill 加载情况；`?refresh=1` 重新探测 |
| GET / PUT | `/api/settings` | 读取 / 更新运行时配置 |
| GET | `/api/skill` | 返回 skill.md 原文 |
| GET / POST | `/api/conversations` | 会话列表 / 新建 |
| GET / PATCH / DELETE | `/api/conversations/:id` | 单会话 / 重命名 / 删除 |
| POST | `/api/conversations/:id/clear` | 清空消息 |
| POST | `/api/conversations/:id/regenerate` | 删除最后一条 AI 回复 |
| POST | `/api/conversations/:id/chat` | **对话**，`{content, stream}`；流式返回 SSE `start/delta/done/error` |
| POST | `/api/render` | 单段 LaTeX → `{kind:'svg', svg}` / `unavailable` / `error` |
| POST | `/api/render-message` | 整条消息 → 渲染块数组 |

---

## 安全说明

LaTeX 是图灵完备的，服务端编译**本质上是在本机执行用户提供的代码**；Showdown 允许原始 HTML，AI 输出也不可信。本项目已做以下限制，但仍建议仅在本地 / 可信环境使用：

- 强制 `-no-shell-escape`，禁止 `\write18` 调用外部命令
- 设置 `openin_any=p` / `openout_any=p`，限制读写路径
- 每次编译使用独立临时目录，结束即删除
- 编译超时 25s、源码长度上限 20000 字符、最多 2 个并发编译
- SVG 输出前移除 `<script>` / `foreignObject` / 事件属性；Showdown 输出经 DOMParser 消毒
- AI 网关的 Key 只存本地文件，不回显到前端

如需公网部署，建议再加容器隔离、非 root 用户、只读文件系统、CSP 与速率限制。

---

## 常见问题

**Q：打开页面提示「前端尚未构建」？**
运行 `./setup.sh` 或手动 `npm install && npm run build`，然后重启 `./start.sh`。开发模式用 `npm run dev`（需同时运行 `npm start`）。

**Q：图形块显示「未检测到可用 TeX 引擎」？**
- **Termux / Android**：`pkg install tectonic poppler`，不要用 npm 的 Linux 平台包。
- **普通 Linux / macOS / Windows**：先确认 `node_modules/node-tectonic-*/bin/tectonic` 存在。`node-tectonic` 只是 JS 包装层，真正的引擎在平台包 `node-tectonic-<os>-<arch>` 里，它是 optionalDependency；`npm install --omit=optional`、npm 配置了 `omit=optional`，或镜像源缺少平台包时，npm 会**静默跳过且仍返回成功**。修复：

```bash
npm install --include=optional
# 若仍缺失，按平台显式安装（下面是 Linux x64 示例）
npm install --no-save node-tectonic-linux-x64
```

macOS Apple Silicon 用 `node-tectonic-darwin-arm64`，Windows x64 用 `node-tectonic-windows-x64`，也可用 `node -p "require('node-tectonic').platformPackageName()"` 自动获取。然后安装 PDF→SVG 转换工具：Ubuntu/Debian 用 `apt-get install poppler-utils`，macOS 用 `brew install poppler`。若仍失败，可安装系统 TeX Live（`texlive-latex-base/recommended/extra`、`texlive-pictures`、`dvisvgm`）作为回退。

**Q：`neuralnetwork` 报 `File 'neuralnetwork.sty' not found`？**
项目已内置 `tex/neuralnetwork.sty`：系统 TeX 走 `TEXINPUTS`，内置 Tectonic 会在编译前把 `tex/*.sty` 复制到临时目录。若仍报错，说明没走本项目的渲染接口或该文件被删除。

**Q：首次编译图形很慢 / 能离线吗？**
内置 Tectonic 首次遇到新宏包时会联网下载，可能较慢；下载后缓存在 `cache/tex/`，之后离线可用。若需要完全离线，先在有网环境编译一次用到的图形，再打包整个项目目录。

**Q：图里中文变成空白？**
默认导言不带中文字体。编辑 `tex/preamble.tex`，取消注释 `\usepackage[UTF8]{ctex}`（需先安装 CJK 宏包），保存后缓存自动失效。

**Q：想加自己的 TikZ 库 / 全局样式？**
写进 `tex/preamble.tex`，**不要**让 AI 在代码块里输出 `\usepackage` 或 `\usetikzlibrary`。

**Q：Markdown 表格里的公式排版乱了？**
公式块是跨整条消息切分的，表格单元格里的 `$$` 会把表格拆开。请把公式放在表格外的独立段落里（skill.md 已提醒模型）。

**Q：回复很慢？**
首次编译某张图需要几秒，之后命中 `cache/` 立即返回。可清空 `cache/` 或用图卡上的「重新编译」。

**Q：换模型后输出格式乱了？**
确认「设置」里「自动注入 skill.md」已开启；也可在「附加 System Prompt」补一句「所有图形必须放在语言标签为 LaTeX 的围栏代码块中」。

---

## 许可

本项目代码为 MIT。第三方依赖：

- `tex/neuralnetwork.sty` 来自 [battlesnake/neural](https://github.com/battlesnake/neural)（Mark K Cowan），**GPL-2.0**，详见 `tex/LICENSE-NEURALNETWORK.txt` 与 `tex/UPSTREAM-README.txt`
- `oreui-web` 为粉丝自制的非官方 Ore UI 组件库，**MPL-2.0**；仅视觉参考官方 Ore UI，与 Mojang / Microsoft 无关联。作为依赖使用并定制主题无需开源整个项目
- `showdown`、`katex`、`react`、`vite`、`express` 沿用各自开源许可
