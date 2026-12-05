# latex_render

在本地用 TeX 引擎编译 LaTeX，把结果作为 SVG 直接显示在对话里。适合行间公式、TikZ 图、表格、完整文档。

## 参数

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `latex` | string | 是 | LaTeX 源码。纯公式、TikZ 环境或完整 `\documentclass` 文档；不要包代码围栏 |
| `title` | string | 否 | 结果卡片标题 |

## 支持的输入

1. **纯公式**：`\frac{a}{b}`、`\int_0^1 x^2\,dx`，会自动补 `\[...\]` 并按行间公式编译。
2. **TikZ / 环境**：`\begin{tikzpicture}...\end{tikzpicture}`、`\begin{axis}...`、`\begin{table}...`。
3. **完整文档**：以 `\documentclass` 开头，按原样编译，不再自动加导言。

编译前会自动修复常见结构问题：

- 有 `\documentclass` 但漏了 `\begin{document}`：自动补全为完整文档。
- 完整文档里用了 TikZ / PGFPlots / neuralnetwork / amsmath 但忘了 `\usepackage`：自动补到 `\begin{document}` 之前。
- 片段里误带 `\documentclass`、`\usepackage`、`\begin{document}`：自动去掉后按片段包裹。
- 缺少结尾 `\end{document}`：自动补齐。
- `\addplot` 表达式里误用 `\ln(...)`、`\sin(...)`、`**`、`\pi`、`\cdot`：自动改成 pgfmath 语法，并在返回结果里列出修正项，提醒模型后续直接使用正确写法。

## 示例

```json
{"latex": "\\frac{\\partial f}{\\partial x} = \\lim_{h\\to 0}\\frac{f(x+h)-f(x)}{h}", "title": "导数定义"}
```

```json
{"latex": "\\begin{tikzpicture}\\draw[->] (0,0)--(2,1);\\end{tikzpicture}", "title": "向量"}
```

## 返回

- 成功：`已本地编译并显示在对话中（math_id=math_xxx，标题「...」）。不要重复渲染同一内容。`
- 若自动修正过表达式，前面会附带 `已自动修正 PGFPlots 表达式：…` 和 pgfmath 语法提示。
- 引擎不可用：`未能本地编译：...`，建议改用 `$$...$$` 交给 KaTeX。
- 编译失败：`LaTeX 编译失败：...` + 日志末尾约 2500 字符。

## 注意

- 同一内容不要反复调用；结果会带 `math_id`，可用 `inspect_artifact` / `reuse_artifact`。
- 纯公式优先直接用 `$$...$$`（KaTeX 更快）；含 TikZ、`\documentclass`、复杂宏时才用本工具。
- 默认自动加载 amsmath/amssymb/mathtools/xcolor/tikz/pgfplots/neuralnetwork 及常用 TikZ 库；`circuitikz`、`forest`、`tikzcd` 环境会按需自动加载对应宏包。
- 需要额外宏包或 TikZ 库时，写入 `tex/preamble.tex`，不要在片段里写 `\usepackage`。
- 禁止 shell-escape；`\includegraphics` 等外部文件不可用。
- 详细语法与排错见 `skill/LaTeX/`。
