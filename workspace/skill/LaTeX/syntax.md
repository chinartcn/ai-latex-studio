# LaTeX 语法大全

## 1. 最小结构

```latex
\documentclass[11pt,a4paper]{article}
\usepackage[utf8]{inputenc}
\usepackage[T1]{fontenc}
\usepackage{amsmath,amssymb}
\usepackage{hyperref}
\title{标题}
\author{作者}
\date{\today}
\begin{document}
\maketitle
\begin{abstract}
摘要文字。
\end{abstract}
\section{引言}
正文。
\end{document}
```

片段模式下不需要 `\documentclass ... \begin{document}`，服务端会自动包一层 `standalone` 文档；只有需要完整版面（多页、页眉页脚、摘要、参考文献）时才写完整文档。

## 2. 文档类

| 文档类 | 用途 |
| --- | --- |
| `article` | 文章、报告（最常用） |
| `report` | 长篇报告、有章（chapter） |
| `book` | 书籍 |
| `beamer` | 幻灯片 |
| `standalone` | 单个图/公式，服务端默认使用 |
| `ctexart` | 中文文章（需 ctex 宏包） |

常用选项：`11pt`、`a4paper`、`twoside`、`twocolumn`、`landscape`。

## 3. 章节层级

```latex
\part{} \chapter{}        % report/book
\section{} \subsection{} \subsubsection{}
\paragraph{} \subparagraph{}
\section*{不编号标题}
\tableofcontents
```

## 4. 文本格式

```latex
\textbf{粗体} \textit{斜体} \underline{下划线} \texttt{等宽}
\textsc{小型大写} \textsf{无衬线} \textrm{衬线}
{\Large 大字号} {\small 小字号}
\emph{强调（可嵌套）}
\footnote{脚注}
```

换行：段落之间空一行；强制换行用 `\\` 或 `\newline`；换页 `\newpage` / `\clearpage`。

水平间距：`\quad`、`\qquad`、`\hspace{1cm}`、`\hfill`；垂直间距：`\vspace{1cm}`、`\bigskip`、`\medskip`、`\smallskip`。

## 5. 列表

```latex
\begin{itemize}
  \item 无序项
  \item 另一项
\end{itemize}

\begin{enumerate}
  \item 第一
  \item 第二
\end{enumerate}

\begin{description}
  \item[术语] 解释
\end{description}
```

嵌套最多四层，可自定义标签：`\item[(a)]`。

## 6. 表格

```latex
\begin{table}[htbp]
  \centering
  \caption{示例表}
  \label{tab:demo}
  \begin{tabular}{lcr}
    \toprule
    名称 & 数值 & 说明 \\
    \midrule
    A & 1.0 & 第一行 \\
    B & 2.5 & 第二行 \\
    \bottomrule
  \end{tabular}
\end{table}
```

- 列格式：`l` 左、`c` 中、`r` 右、`p{4cm}` 固定宽自动换行、`|` 竖线。
- `\toprule/\midrule/\bottomrule` 来自 `booktabs`，比 `\hline` 更美观。
- 跨行 `\multirow{2}{*}{内容}`（multirow），跨列 `\multicolumn{2}{c}{内容}`。
- 宽表可用 `\resizebox{\linewidth}{!}{...}`（graphicx）或 `tabularx`。

## 7. 图与浮动体

```latex
\begin{figure}[htbp]
  \centering
  \includegraphics[width=0.8\linewidth]{example.png}
  \caption{图注}
  \label{fig:demo}
\end{figure}
```

`[htbp]` 依次表示此处、页顶、页底、独立页。片段渲染时图片路径不可用（临时目录），需要图片请用 TikZ 或 SVG 代码块。

## 8. 交叉引用

```latex
\label{sec:intro}
\ref{sec:intro}       % 编号
\pageref{sec:intro}   % 页码
\eqref{eq:main}       % 公式带括号
\autoref{fig:demo}    % 自动前缀（hyperref）
```

需要编译两遍才能稳定，片段模式通常只编译一遍，交叉引用可能显示 `??`。

## 9. 代码与原文

```latex
\begin{verbatim}
原样输出 \LaTeX
\end{verbatim}

\begin{lstlisting}[language=Python]
print("hi")
\end{lstlisting}
```

`lstlisting` 需要 `listings` 宏包；行内代码用 `\verb|code|`。

## 10. 字体与特殊字符

转义：`\%`、`\&`、`\$`、`\#`、`\_`、`\{`、`\}`、`\textbackslash`、`\~{}`、`\^{}`。

连字符：`-` 短横、`--` 中横（en dash）、`---` 长横（em dash）；省略号 `\ldots`（公式用 `\dots`）。

引号：`` ``文字'' `` 得到 “文字”。

## 11. 页面与版式

```latex
\usepackage[margin=2.5cm]{geometry}
\setlength{\parindent}{0pt}
\setlength{\parskip}{0.5em}
\linespread{1.3}
\pagestyle{fancy}   % fancyhdr
```

## 12. 常见结构

- 定理：`\newtheorem{theorem}{定理}` + `\begin{theorem}...\end{theorem}`（amsthm）。
- 摘要：`\begin{abstract}...\end{abstract}`（article/report）。
- 参考文献：`\begin{thebibliography}{9}\bibitem{key} ...\end{thebibliography}`，或 BibTeX（片段模式不跑 bib 流程）。
- 附录：`\appendix` 后章节自动改为 A、B。

## 13. 写片段时的建议

- 只写内容，不写导言，能少出错。
- 需要额外宏包时，优先使用默认已加载的（见 [packages.md](packages.md)）。
- 不要在片段里写 `\usepackage`（会与自动导言冲突），完整文档除外。
- 一图一环境，避免把多个 `tikzpicture` 混在一个片段里排查困难。
