# 宏包与扩展

## 1. 自动加载的宏包

服务端为每个片段自动包裹 `standalone` 文档，并加载：

```latex
\documentclass[preview,border=6pt]{standalone}
\usepackage[utf8]{inputenc}
\usepackage[T1]{fontenc}
\usepackage{amsmath,amssymb,mathtools}
\usepackage{xcolor}
\usepackage{tikz}
\usetikzlibrary{arrows.meta,positioning,shapes,shapes.geometric,shapes.misc,
  calc,fit,backgrounds,chains,decorations.pathreplacing,matrix,patterns,intersections}
\usepackage{pgfplots}
\pgfplotsset{compat=1.18}
\usepackage{neuralnetwork}
```

所以片段里可直接用：数学、颜色、TikZ 全部上述库、PGFPlots、neuralnetwork。

## 2. 如何扩展

不要在每个片段里写 `\usepackage`（片段模式下会与自动导言重复或冲突）。推荐两种方式：

1. **完整文档**：片段自带 `\documentclass` 与导言，服务端检测到后不再包裹。
2. **修改 `tex/preamble.tex`**：这里的内容会插入到自动导言的 `\begin{document}` 之前；修改后 SVG 缓存自动失效。

```latex
% tex/preamble.tex 示例
\usepackage{ctex}                 % 中文
\usetikzlibrary{automata,arrows}  % 额外 TikZ 库
\tikzset{block/.style={draw, rounded corners, fill=blue!8}}
\newcommand{\R}{\mathbb{R}}
```

## 3. 常用但未默认加载的宏包

| 宏包 | 用途 | 说明 |
| --- | --- | --- |
| `booktabs` | 三线表 | 完整文档里加 |
| `graphicx` | 插图 | 片段渲染无外部图片 |
| `geometry` | 页边距 | 仅完整文档有意义 |
| `hyperref` | 超链接 | 完整文档 |
| `listings` / `minted` | 代码高亮 | minted 需要 shell-escape，受限制 |
| `algorithm2e` / `algorithmicx` | 伪代码 | 完整文档 |
| `cancel` | 约分标记 | 需显式加载 |
| `tikz-cd` | 交换图 | 可用 `tikzcd` 环境，需确认已加载 |
| `forest` | 树形图 | 需显式加载 |
| `ctex` | 中文 | 依赖中文字体，见 [tips.md](tips.md) |

## 4. TikZ 库补充

默认已含常见库；若需要 `automata`、`decorations.markings`、`decorations.pathmorphing`、`mindmap`、`trees` 等，请写入 `tex/preamble.tex`：

```latex
\usetikzlibrary{automata,decorations.markings,decorations.pathmorphing,trees}
```

## 5. 限制

- **禁用 shell-escape**：`\write18`、minted 外部程序、部分 `pgfplots` 外部化不可用。
- **无网络宏包**：Tectonic 首次使用某宏包时需要联网下载并缓存；离线环境只限已缓存宏包。
- **无外部文件**：片段在临时目录编译，`\includegraphics{...}` 找不到项目文件；用 TikZ/SVG 代替。
- **源码长度**：受 `TEX_MAX_SOURCE` 限制（设置项），超长会直接报错。
- **并发**：默认最多 2 个编译任务（`TEX_CONCURRENCY`），超时会终止。
- **中文**：需要 `ctex` 与中文字体；DVI 工具链下可能需改用 pdflatex 链。

## 6. 完整文档模式

```latex
\documentclass[11pt,a4paper]{ctexart}
\usepackage[margin=2.5cm]{geometry}
\usepackage{booktabs,amsmath,amssymb,tikz}
\usetikzlibrary{positioning,arrows.meta}
\title{报告}
\author{作者}
\begin{document}
\maketitle
...
\end{document}
```

服务端检测 `\documentclass` 后按原样编译，不再自动加导言。

## 7. 排查宏包问题

- `File 'xxx.sty' not found`：宏包未安装/未缓存；改用默认宏包或写入 `preamble.tex` 后重试。
- `Option clash for package`：同一宏包被加载两次且选项不同；片段里删除 `\usepackage`。
- `Undefined control sequence`：宏包未加载或命令拼写错误。
- 详细日志会随 `latex_render` 失败结果返回，取最后 6000 字符。
