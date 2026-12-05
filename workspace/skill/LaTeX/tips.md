# 排错与技巧

## 1. 渲染分工

| 输入 | 渲染方式 | 特点 |
| --- | --- | --- |
| `$...$`、`$$...$$`、`\(...\)`、`\[...\]` | KaTeX（前端） | 快，纯公式；不支持 TikZ/部分宏 |
| ` ```latex ` / `latex_render` 且含绘图或 `\documentclass` | TeX 引擎 → SVG | 支持 TikZ/PGFPlots/完整文档 |
| ` ```latex ` 纯公式 | KaTeX | 同上 |
| ` ```svg ` | 直接显示 SVG | 必须含 `<svg>` 根元素 |

判断是否走 TeX：源码含 `\begin{tikzpicture|axis|neuralnetwork|...}`、`\documentclass`、`\usetikzlibrary`、`\draw`、`\node` 等。

## 2. 编译失败排查

1. 看返回日志最后几行，通常是第一个错误。
2. 常见原因：环境未闭合、`\left`/`\right` 不配对、`&` 用错环境、宏包缺失、箭头样式未加载。
3. 逐段简化：先去掉样式，再逐步加回，定位出错行。
4. 纯公式若 KaTeX 报错，改用 `latex_render` 走 TeX 引擎。

优先检查：

- `\begin{X}` 与 `\end{X}` 是否同名成对。
- 数学环境里是否有裸中文或未转义的 `% & # _ $`。
- TikZ 节点是否先定义后引用。
- `\usepackage` 是否误写在片段里。

## 3. 中文支持

- 纯中文文本公式用 `\text{中文}`，是否显示取决于字体。
- 完整中文文档需 `ctex`：

```latex
\documentclass[UTF8]{ctexart}
```

或写入 `tex/preamble.tex`：

```latex
\usepackage[UTF8]{ctex}
```

- 需要系统安装 `texlive-lang-chinese` 等字体包；缺字体时可能显示空白或方框。
- Termux 等环境 DVI 工具链可能不支持某些 CJK 方案，必要时改用 pdflatex + pdftocairo。

## 4. 缓存与重编译

- 成功结果按「工具链 + 导言 + 源码」哈希缓存。
- 修改 `tex/preamble.tex` 或源码后缓存自动失效。
- 编译失败不缓存，可直接重试。
- 缓存位置：`cache/`；清理 `cache/tex/` 可释放 TeX 宏包缓存（会导致重新下载）。

## 5. 性能建议

- 公式能用 KaTeX 就不要走 TeX 编译。
- 大图减少 `samples`、简化循环、避免过多节点。
- 多个小图可合并为一个 `tikzpicture` 减少编译次数。
- 编译默认并发 2，长任务不要同一轮并发太多渲染。

## 6. 尺寸与裁剪

- 图被裁边：`standalone` + `border=6pt` 自动裁切，超出边界的内容会丢失；用 `\useasboundingbox` 显式指定范围。
- 图太大：`scale=0.8`、`transform shape`，或缩小 `width/height`。
- 公式太宽：用 `align` 分行，或 `\resizebox{\linewidth}{!}{...}`（需完整文档加 graphicx）。

## 7. 字体大小与颜色

```latex
{\small ...} {\footnotesize ...}
\tikzset{every node/.style={font=\small}}
\color{red} \textcolor{blue}{...} \colorbox{yellow}{...}
```

颜色可用 `red!50!black`、`blue!20` 等混合写法；透明度用 `opacity`/`fill opacity`。

## 8. 代码块写法

- LaTeX 代码块用 ` ```latex ` 或 ` ```tex `。
- 不要在外层再包 `$` 或 `\[`（TikZ 文档本身不是公式）。
- 一段代码块只放一个完整可编译片段。
- 服务端会自动修复常见结构问题：补 `\begin{document}`/`\end{document}`、为完整文档补 TikZ/PGFPlots/neuralnetwork/amsmath 宏包、去掉片段里误带的 `\documentclass`/`\usepackage`。
- SVG 用 ` ```svg `，必须是合法 `<svg>...</svg>`，不能是 HTML 片段。

## 9. 交叉引用与编号

片段模式只编译一遍，`\ref`/`\eqref` 常显示 `??`。需要正确编号时：

- 用完整文档并接受可能的不稳定；
- 或直接手写编号文本，避免依赖两遍编译。

## 10. 常见报错速查

| 报错 | 处理 |
| --- | --- |
| `Missing $ inserted` | 数学环境外用了数学命令，或数学环境里写了文本；用 `\text{}` 或补 `$` |
| `Undefined control sequence` | 命令拼写错误或宏包未加载 |
| `Runaway argument` | 括号/环境未闭合 |
| `Extra alignment tab` | `&` 数量超过列定义 |
| `File ended while scanning use of` | 环境/命令缺 `}` 或 `\end` |
| `Package tikz Error: Giving up on this path` | 坐标/路径语法错误 |
| `Dimension too large` | 数值超出 TeX 范围 |
| `TeX capacity exceeded` | 结构过大，简化 |
| `! Emergency stop` | 严重语法错误，回看第一处报错 |
| `pdfTeX error` | 输出/字体问题，换工具链或字体 |

## 11. 最佳实践清单

- 先能编译的最小版本，再逐步加样式。
- 一个片段只解决一个图/一个公式组。
- 优先默认宏包与库，减少环境差异。
- 图形用矢量（TikZ/SVG），避免位图模糊。
- 需要长期复用的导言与样式放 `tex/preamble.tex`。
- 长输出用 `node_run` 生成，不要把大段数据塞进 LaTeX。
