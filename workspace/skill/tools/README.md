# 工具导览

本项目内置 36 个工具，按用途分为六类。每个工具都有独立文档，写明用途、参数、返回与示例。
写交互界面 / 悬浮窗前，先读 [ore-api.md](ore-api.md) —— widget 运行时的完整 API 参考（组件、状态、生命周期、页面操作、通信、主题、持久化等）。复杂交互界面用 [lit.md](lit.md) 的 Lit 组件写法。

> `ore-api.md` / `lit.md` 是**参考资料**，不是工具名；不要把它们当作 `lit(...)`、`ore-api(...)` 调用。工具只能是下表中带反引号的名称。

## MCP 动态工具

在设置面板「MCP · 工具服务器」中启用远程 MCP Server 后，其工具会自动加入模型工具列表，命名为 `mcp_<服务器名>_<工具名>`，不占用下方 36 个内置工具名额。参数按各工具的 JSON Schema 传入，详见 [mcp.md](mcp.md)。

## 数学与排版

| 工具 | 一句话说明 | 文档 |
| --- | --- | --- |
| `math_eval` | 普通数值计算（mathjs） | [math_eval.md](math_eval.md) |
| `math_symbolic` | 符号运算：化简/求导/积分/解方程（nerdamer） | [math_symbolic.md](math_symbolic.md) |
| `math` | 执行 .math 脚本：数值、符号与 if/for/while 混用，支持 def/export/import 与点集计算 | [math.md](math.md) |
| `math_console` | 开启 .math 交互区（REPL），反复执行并保留变量/函数 | [math.md](math.md) |
| `latex_render` | 本地编译 LaTeX/TikZ 并显示 | [latex_render.md](latex_render.md) |
| `math_plot` | 绘制一元函数图像 | [math_plot.md](math_plot.md) |
| `chart` | 用 Chart.js 展示柱状/折线/饼图等 | [chart.md](chart.md) |
| `canvas` | 用 @napi-rs/canvas 绘制位图并输出 PNG；支持 def 复用、.canvas DSL 与 .math 函数联动 | [canvas.md](canvas.md) |
| `read_image` | 读取本地图片并显示在对话中 | [read_image.md](read_image.md) |
| `save_svg` | 把编译好的 SVG 保存到 workspace | [save_svg.md](save_svg.md) |

## 交互与界面

| 工具 | 一句话说明 | 文档 |
| --- | --- | --- |
| `ask_user` | 阻塞式提问，等用户回答后继续 | [ask_user.md](ask_user.md) |
| `render_ui` | 渲染可交互界面（问卷/待办/自定义），可设为页面悬浮窗 | [render_ui.md](render_ui.md) |
| `show_artifact` | 把公式图 / TikZ / SVG / 任意文件 / 任务展示为可查看下载的卡片 | [show_artifact.md](show_artifact.md) |
| `show_artifacts` | 把多个产物汇总为一张集合卡片，支持 workspace 路径 | [show_artifact.md](show_artifact.md) |
| `list_ui` | 列出本会话的交互组件与悬浮窗 | [list_ui.md](list_ui.md) |
| `close_ui` | 关闭交互组件或悬浮窗 | [close_ui.md](close_ui.md) |
| `spawn_agent` | 非阻塞创建子 agent | [spawn_agent.md](spawn_agent.md) |
| `agent_send` | 给主 agent / 子 agent 发消息 | [agent_send.md](agent_send.md) |
| `agent_inbox` | 读取 agent 消息 | [agent_inbox.md](agent_inbox.md) |
| `agent_list` | 列出子 agent 状态 | [agent_list.md](agent_list.md) |

## 文件与执行

| 工具 | 一句话说明 | 文档 |
| --- | --- | --- |
| `fs_read` | 读取 workspace/ 内的文本文件 | [fs_read.md](fs_read.md) |
| `fs_write` | 写入 workspace/ 内的文本文件 | [fs_write.md](fs_write.md) |
| `fs_edit` | 精确局部替换 workspace/ 文件内容 | [fs_edit.md](fs_edit.md) |
| `fs_list` | 列出 workspace/ 目录 | [fs_list.md](fs_list.md) |
| `node_run` | 运行 Node.js 代码（可后台） | [node_run.md](node_run.md) |
| `shell` | 在权限范围内执行 shell 命令（需聊天栏下方开启） | [shell.md](shell.md) |

## 扩展系统

| 工具 | 一句话说明 | 文档 |
| --- | --- | --- |
| `ext_list` | 列出已安装扩展、启用状态与 UI 槽位 | [ext_list.md](ext_list.md) |
| `ext_write` | 创建或更新扩展（manifest + 文件） | [ext_write.md](ext_write.md) |
| `ext_manage` | 启停 / 删除 / 导出 / 安装扩展 | [ext_manage.md](ext_manage.md) |

## 联网

| 工具 | 一句话说明 | 文档 |
| --- | --- | --- |
| `web_search` | 联网搜索，返回标题/链接/时间/摘要 | [web_search.md](web_search.md) |
| `web_fetch` | 抓取公网网页并提取正文 | [web_fetch.md](web_fetch.md) |

## 产物与记忆

| 工具 | 一句话说明 | 文档 |
| --- | --- | --- |
| `list_artifacts` | 列出所有带 id 的产物 | [list_artifacts.md](list_artifacts.md) |
| `inspect_artifact` | 按 id 查看产物详情 | [inspect_artifact.md](inspect_artifact.md) |
| `reuse_artifact` | 按 id 再次调用产物 | [reuse_artifact.md](reuse_artifact.md) |
| `remember` | 写入长期记忆（必须带标题） | [remember.md](remember.md) |
| `recall` | 检索长期记忆正文 | [recall.md](recall.md) |
| `log` | 写入 / 读取 / 清空全局日志（跨会话共享） | [log.md](log.md) |

## id 约定

| 前缀 | 来源 |
| --- | --- |
| `job_` | 后台任务 |
| `math_` | `latex_render` / `math_plot` / `math_symbolic` / `math` 的编译结果 |
| `svg_` | 消息中的 SVG 代码块 |
| `ask_` | `ask_user` 提问 |
| 上传文件 id（无固定前缀） | 用户上传的图片 / 文档 / zip 等，出现在 `list_artifacts` 的 `file` 类别 |
| 16 位十六进制（如 `3f2a9c1b4d5e6f70`） | `render_ui` 创建的组件 |

## 通用建议

- 不确定参数时先读对应文档，不要臆造字段。
- 多步数学推导、数值与符号混用、循环/条件 → `math` 工具 + `.math` 脚本。
- 长任务用 `node_run(background:true)`，再用 `inspect_artifact` 查进度。
- 需要复用已有结果时先 `list_artifacts`，再 `inspect_artifact` / `reuse_artifact`。
- 工具失败会返回错误文本；不要原样重复调用同一参数，先看清原因。
