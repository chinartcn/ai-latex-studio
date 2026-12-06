# LaTeX 导览

本目录覆盖本项目里 LaTeX 的写法、渲染规则与常见坑。

| 文件 | 内容 | 适用场景 |
| --- | --- | --- |
| [syntax.md](syntax.md) | 文档结构、章节、列表、表格、图片、交叉引用、字体与页面设置 | 写论文/报告/简历等完整文档 |
| [math.md](math.md) | KaTeX 内置能力总览、数学环境、对齐、矩阵、分段、高级写法（宏/箭头/微调/颜色/多行模板）、常见错误（含 `\r` 与重音命令冲突） | 行内/行间公式、推导、定义、KaTeX 排错 |
| [tikz.md](tikz.md) | tikzpicture、节点与箭头、定位、流程图、树、PGFPlots、neuralnetwork | 示意图、函数图像、神经网络图 |
| [packages.md](packages.md) | 默认可用宏包、TikZ 库、自定义导言、扩展与限制 | 需要额外宏包/样式时 |
| [tips.md](tips.md) | 编译机制、KaTeX 与 TeX 的分工、缓存、报错排查、中文支持 | 图不显示、编译失败、结果不对 |

## 渲染机制速览

1. 纯公式（不含 `\begin{tikzpicture}`、`\documentclass` 等）由前端 **KaTeX** 直接渲染，速度快、不支持 TikZ。
2. 含绘图/完整文档的片段由服务端 **TeX 引擎**编译成 SVG（`latex_render` 工具或 ` ```latex ` 代码块）。
3. 只有成功结果会缓存；源码或 `tex/preamble.tex` 改变后缓存自动失效。
