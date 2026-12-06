# skill 导览

这里存放随项目预置的参考资料，供 AI 在需要时用 `fs_list` / `fs_read` 查阅。不需要每次全部加载，按需读取即可。

## 目录

| 目录 | 内容 | 何时查阅 |
| --- | --- | --- |
| [LaTeX/](LaTeX/README.md) | LaTeX 语法、数学公式、TikZ/PGFPlots、宏包与排错技巧 | 需要写复杂公式、绘图、表格或完整文档时 |
| [tools/](tools/README.md) | 每个内置工具的详细说明（参数、返回、示例、注意事项） | 不确定某个工具怎么用、参数含义或返回格式时 |
| [canvas-examples.md](canvas-examples.md) | 27 个画布绘制示例 + 14 个画板 JS 函数调用示例，另含贝塞尔 / 样条、`def` 复用、`.canvas` `import` 与 `.math` 联动示例；全部示例已落地到 [canvas-examples/](canvas-examples/) 下的 `.canvas` 文件，并含 5 个 `.math` + `.canvas` 混合示例 | 需要画苹果、香蕉、几何体、图表、图标等画布内容时 |

## 使用方式

- 先 `fs_list("skill", {recursive:true})` 看有哪些文件。
- 再 `fs_read("skill/tools/render_ui.md")` 读取具体文档。
- 这些文件是只读参考，不要改写；需要写内容时放到 `workspace/` 的其他位置。

## 快速索引

- 公式怎么排版更稳 → `LaTeX/math.md`
- 画流程图 / 神经网络 / 函数图 → `LaTeX/tikz.md`
- 编译失败、中文乱码、宏包缺失 → `LaTeX/tips.md`
- 符号化简 / 求导 / 积分 / 解方程 → `tools/math_symbolic.md`
- 写 .math 脚本、数值与符号混用、`def` / `export` / `import`、点集计算 → `tools/math.md`
- 普通数值计算 → `tools/math_eval.md`
- 交互界面怎么做 → `tools/render_ui.md`
- widget 运行时 API 速查（组件/状态/生命周期/主题/存储/通信）→ `tools/ore-api.md`
- 复杂交互 UI（时钟/仪表盘/表单列表）用 Lit → `tools/lit.md`
- 把图形展示成产物卡片 → `tools/show_artifact.md`
- 长任务放后台 → `tools/node_run.md`
- 产物 id 怎么查、怎么复用 → `tools/list_artifacts.md`
- 画苹果 / 水果 / 几何体 / 图表 / 图标 → `canvas-examples.md`
