# 更新日志

本项目的重要变更记录在此文件中。版本号遵循 [SemVer](https://semver.org/lang/zh-CN/)。

## 发版策略

- **不逐提交、不逐版本发布**：日常修复与功能先合入 `main`，通过 `./update.sh` 或设置页「检查更新」拉取。
- 积累约 **3–5 个功能版本**，或出现需要明确告知用户的破坏性变更 / 重要修复时，再统一打 tag、发布 GitHub Release 与离线运行包。
- 发布时同步更新本文件的版本段落，并把 `[Unreleased]` 中已完成的内容归入新版本。

## [Unreleased]

### 新增

- 编辑器侧边栏新增「文件」页：浏览 `workspace/` 目录、进入子目录、按名称筛选并打开文件；`.canvas`、`.math`、`.tex` 打开后自动运行（`POST /api/workspace/run`），分别展示画布图片、math 输出/公式/变量与 LaTeX 渲染结果，并支持重新运行与查看源码。

- 新增 `canvas` 工具：基于 `@napi-rs/canvas` 创建持久化位图画布，先 `create` 建空画布，再用 `draw` 多次追加矩形、圆形、直线、文字、路径与图片，`render` 输出 PNG 并以同一张卡片更新在对话中；默认使用内置 Minecraft 字体。
- `canvas` 工具 `create` 后立即在对话中显示画板，后续 `draw` / `script` 与外部 `ore.canvas` 修改都会实时刷新同一块画板；新增 `read` 直接从内存渲染并读取画布，不必先保存到本地，显示过程也不再写入 workspace（仅 `save` 落盘）。
- `canvas` 工具支持 `script` 直接执行 JS 操作 `ctx` / `canvas`（提供 `ore.rect/circle/line/text/image` 等助手，作为 `script` 操作持久化并重放），并新增 `save` 按 png/jpg/webp 保存到任意 `workspace/` 路径。
- `canvas` 工具新增基础图形 `bezier`（三次贝塞尔）、`spline` / `curve`（经过多点的平滑曲线）；同时新增画布变量：`action=vars` 定义后可在 `ops` 中用 `{{名称}}` / `$名称` 引用，脚本中可用 `vars` / `setVar` / `getVar`。
- `.math` 支持代码块函数 `def` / `export def` / `return` 与 `import "other.math"`，新增 `point` / `linspace` / `sample` 点集计算；`.canvas` 可 `import` `.math` 并直接调用其导出函数，把计算结果用于绘图。
- widget / 扩展可用 `ore.math.import("lib/curves.math", "别名")` 导入 `.math` 模块，按文件名或别名调用 `ore.math.<名称>.<函数>(...)`（返回 Promise）；新增 `/api/math/import` 与 `/api/math/call`。
- 新增 `math_console` 交互式工具：开启可反复执行的 `.math` 交互区（REPL 面板），变量、函数与 `import` 在会话内保留，支持 `open / eval / reset / close / list` 与 `/api/math/session/*` 接口。
- `canvas-examples.md` 的全部示例已落地为可运行的 `.canvas` 文件（`workspace/skill/canvas-examples/`，含 27 个 ops 示例、16 个脚本示例及 `import`、`.math` 联动示例），可直接用 `canvas action=run` 运行。
- 新增 5 个 `.math` + `.canvas` 混合示例（`canvas-examples/mix/`）：心形、玫瑰线、双函数叠加、正态分布、李萨如；由 `.math` 计算点集与函数值，`.canvas` 负责坐标映射与绘制。
- 画布脚本新增**循环 JIT**：`script` / `.canvas` 的循环与 `.math` 点集结果首次执行后录制为 op 列表，变量与图形定义不变时直接重放，避免每次 `render` / `save` 重跑循环；`ctx` 直绘、随机/时间相关脚本仍实时执行。
- `canvas` 工具支持图形复用与 `.canvas` 绘图 DSL：`action=def` 可定义并持久化命名图形，之后用 `{op:"call",name,args}` 或脚本直接调用；`action=run` 可运行 workspace 内的 `.canvas` 文件，DSL 在 JS 基础上支持 `def`、`import "other.canvas"`、`if` / `for` / `while` 与计算。
- `@napi-rs/canvas` 改为可选依赖并延迟加载，缺少平台原生模块时自动回退 `canvas`（node-canvas）/ `@irithell-js/canvas-termux`，支持 32 位 Termux；两者都不可用时服务仍可正常启动。内置 Minecraft 字体新增 TTF 版本供 node-canvas 注册。
- `read_image` 与画布 `image`（含脚本 / `.canvas` DSL）支持导入外部图片：`http(s)` URL 与 `data:image` base64，远程下载 15 秒超时、单张最大 40MB，并在内存缓存 10 分钟避免重绘时重复下载。
- 新增 `read_image` 工具：从 workspace 相对路径或本机绝对路径读取 PNG/JPEG/WebP/GIF/BMP/SVG，可等比缩放，外部图片自动复制到 `workspace/images/` 并显示在对话中。
- Ore API 1.9.0：新增 `ore.canvas`（`create/draw/get/list/remove/imageUrl`）与 `/api/canvas/*` 接口，widget 与扩展可直接调用服务端画布。
- 新增 `chart` 工具：用 Chart.js 在对话中直接展示柱状、折线、饼图、环形、雷达、极坐标、散点与气泡图；支持内联 `data`（记录数组 / `{labels,datasets}` / `{labels,series}`）或读取 `workspace/` 内的 `.json` / `.csv` / `.tsv`。
- Ore API 1.8.0：widget 与扩展页面内置 Chart.js 4，新增 `ore.chart(canvas, config)` / `ore.Chart`；`vendor/chart/chart.umd.js` 由 `npm run build:chart` 从 `node_modules` 复制，离线包可用。
- MCP 工具服务器：设置中可添加远程 MCP Server（Streamable HTTP）、Token 与启停状态，支持「测试连接」；服务器工具会自动以 `mcp_<服务器名>_<工具名>` 加入模型可用工具，参数按其 JSON Schema 直传，返回文本或 `structuredContent`。新增 `MCP_SERVERS` 配置与 `/api/mcp/test`。
- 搜索自定义来源新增 **MCP Server** 类型：可填写远程 Streamable HTTP 端点、Bearer Token、工具名与参数模板；工具名留空时自动从 `tools/list` 选择搜索类工具，支持 JSON / SSE 响应与 Markdown/裸链接文本归一化。
- 全局日志：新增 `log` 工具与 `/api/logs`（GET / POST / DELETE，已开放 CORS），可写入、读取、清空跨会话共享的日志；widget 与扩展可用 `ore.log(...)` / `ore.log.read(...)` / `ore.log.clear()`，模型、会话、widget、扩展读取的是同一份日志。日志持久化在 `data/logs.jsonl`，保留最近 2000 条。
- Ore API 1.7.0：新增 `ore.log` 全局日志 API。

- 聊天 / `ore.pickFile` 上传文件改存到 `workspace/upload`，1 小时后过期；被对话附件、消息文本或产物卡片引用的文件豁免清理；过期的 `/uploads/*` 访问会返回 404 并删除文件。
- 上传文件 id 会作为附件 id 持久化，`list_artifacts` / `inspect_artifact` / `reuse_artifact` 使用同一套 id；`reuse_artifact` 对文件会重新展示产物卡片。
- 新增 `fs_edit` 工具：支持精确局部替换、直接传入 unified diff / git diff，或通过 `diff_path` 应用 workspace 内的 .diff/.patch 文件（内置 jsdiff 9.0.0 解析，支持多文件），无需整文件重写。
- Ore API 1.6.0：widget 新增完整 workspace 文件管理 `ore.fs.list / read / write / delete / rename / mkdir / url`，不再需要预生成目录索引；`list` 返回 `{path, dirs, files, entries}` 分组结构；删除目录必须显式 `{recursive:true}`；所有路径经宿主 `safePath` 校验，写入上限 8MB。
- 新增 `ore.sharedStore`：与 `ore.store` 同接口，但跨 widget、跨会话共享，便于文件浏览器与编辑器共享状态。
- `/api/workspace/raw` 允许读取 workspace 内点文件，`ore.fs.url()` 可直接用于 `<img src>`。
- mathjs 与 nerdamer 已挂载到 widget / 扩展页面的全局（`math` / `mathjs` / `nerdamer`，以及 `ore.mathjs` / `ore.nerdamer`），无需 CDN 或 `importJS`。

### 修复

- 修复 `.math` 模块缓存后再次调用导出函数会立即报「执行超时」的问题：每次模块调用都会重置超时与步数预算，`.canvas` 反复运行不再受首次加载时间影响。

## [1.1.2] - 2026-12-06

### 修复

- 扩展创建的悬浮窗现在属于扩展本身，在**所有会话**中可见；切换对话后，扩展按钮仍能打开、更新和关闭同一个窗口。
- `ore.pageAction('openWindow', …)` 与 `ctx.hooks.emit('ui:openWindow', …)` 创建的窗口会记录 `extId`，不再被当前会话的窗口列表过滤。
- 普通 `render_ui` 组件仍按会话隔离，不受影响。

### 构建

- 修复 `scripts/build-release.sh` 使用 `npm ci --prefix` 可能误删根目录 `node_modules` 的问题，改为在输出目录内执行。

## [1.1.1] - 2026-12-06

### 新增

- **离线运行包**：`npm run release:zip` 生成 `ai-latex-studio-<version>-runtime.zip`，包含构建后的前端、打包后的服务端、生产依赖与 Tectonic 宏包缓存，解压即用、无需 `npm install`。
- **一键安装**：`install.sh` 自动检查并安装 git / Node，克隆源码后执行 `setup.sh`；支持 Gitee 镜像回退。
- **应用内更新**：设置页「检查更新 / 关于」面板，支持拉取代码、按需构建并重启，实时显示更新日志。
- **工具历史自动压缩**：默认每 15 轮清理一次工具调用明细，保留最近 10 轮；支持设置开关与扩展 `history:compact` 钩子自定义，也可手动压缩。
- **产物集合卡片** `show_artifacts`：在对话内集中展示多个产物，支持应用内查看文本、Markdown、SVG 与图片。
- Widget 运行时新增 `ore.readFile` / `ore.readText` / `ore.readJSON`，可直接读取 workspace 文件。
- 窗口面板支持批量删除、回收站与恢复。
- 命令面板改为聊天栏上方内联面板，支持关闭与移动端退出。
- 工具调用参数流式展示；长对话折叠更早轮次；编辑重发替换原提问。

### 修复

- 修复沙箱 iframe 内无法下载的问题，`ore.download` 改由宿主页面触发。
- 修复悬浮窗尺寸/位置可能超出屏幕、关闭按钮不可见的问题，窗口缩放时自动重算。
- 修复产物卡片 workspace 文件、Lit 模板挂载、窗口 resize 参数兼容等问题。
- 修复 Tailwind 子集编译在无 utility 时误报警告、`zip.file is not a function` 等问题。
- 界面脚本报错后自动回传给 AI 修复。
- 修复会话列表折叠后当前旧会话导致显示异常。

### 安全与许可

- 新增 MIT `LICENSE` 与 `NOTICE`，补充第三方组件、字体与 GPL 聚合说明。
- `update.json` 支持 `disabled: true`，离线运行包写死禁用在线更新，并在前端与 `update.sh` 中拦截。

## [1.1.0]

初始公开版本：React + Showdown + Ore UI 前端、Node.js/Express 后端，支持 TikZ / neuralnetwork 编译为 SVG、多轮对话持久化、OpenAI 兼容网关。Widget / 悬浮窗、扩展系统、命令面板等能力在 1.1.0 周期内陆续加入。
