# TikZ / PGFPlots / 图形

服务端自动加载 `tikz`、`pgfplots`（compat=1.18）、`neuralnetwork`，以及常用 TikZ 库：

- 定位与路径：`arrows.meta`、`arrows`、`positioning`、`calc`、`fit`、`backgrounds`、`chains`、`through`、`bending`、`quotes`、`angles`
- 形状：`shapes`、`shapes.geometric`、`shapes.misc`、`shapes.symbols`、`shapes.arrows`、`shapes.callouts`、`shapes.multipart`
- 装饰：`decorations.pathreplacing`、`decorations.pathmorphing`、`decorations.markings`、`decorations.text`、`patterns`、`intersections`
- 结构：`matrix`、`trees`、`mindmap`、`automata`、`er`、`graphs`、`graphs.standard`
- 其他：`plotmarks`、`shadings`、`fadings`、`perspective`、`spy`、`turtle`、`knots`、`hobby`、`lindenmayersystems`、`calendar`、`folding`

`circuitikz`、`forest`、`tikz-cd` 会在出现对应环境时自动加载。

## 1. 基本绘图

```latex
\begin{tikzpicture}
  \draw (0,0) -- (2,0) -- (2,1) -- cycle;
  \draw[thick, red, dashed] (0,1) circle (0.5);
  \fill[blue!20] (3,0) rectangle (4,1);
  \node at (1,2) {文本};
\end{tikzpicture}
```

坐标单位默认 cm。常用路径：`--` 直线、`-- cycle` 闭合、`circle (r)`、`rectangle (a) (b)`、`arc`、`.. controls ..` 曲线、`parabola`。

样式：`thick/very thick`、`dashed/dotted`、`red/blue!50`、`opacity=0.5`、`rounded corners`、`fill=...`、`line width=1pt`。

## 2. 节点与箭头

```latex
\begin{tikzpicture}[
  box/.style={draw, rounded corners, fill=blue!8, minimum width=2cm, minimum height=8mm},
  ->/.style={->, >=stealth, thick}
]
  \node[box] (a) at (0,0) {输入};
  \node[box] (b) at (3,0) {处理};
  \node[box] (c) at (6,0) {输出};
  \draw[->] (a) -- (b);
  \draw[->] (b) -- (c);
\end{tikzpicture}
```

节点锚点：`(a.north)`、`(a.south east)`、`(a.west)`；相对定位需要 `positioning`：

```latex
\node[box, right=of a] (b) {B};
\node[box, below=1cm of a] (d) {D};
```

箭头：`->`、`<-`、`<->`、`-|>`、`|-` 折线连接。

## 3. 流程图

```latex
\begin{tikzpicture}[
  node distance=1.4cm,
  start/.style={draw, rounded corners, fill=green!12, minimum width=2.6cm, minimum height=1cm},
  step/.style={draw, fill=blue!8, minimum width=3cm, minimum height=1cm},
  dec/.style={draw, diamond, aspect=1.6, fill=orange!12, inner sep=1pt},
  arr/.style={->, >=stealth, thick}
]
  \node[start] (s) {开始};
  \node[step, below=of s] (a) {读取数据};
  \node[dec, below=of a] (d) {满足条件?};
  \node[step, below=of d] (b) {执行操作};
  \node[start, below=of b] (e) {结束};
  \draw[arr] (s) -- (a);
  \draw[arr] (a) -- (d);
  \draw[arr] (d) -- node[right]{是} (b);
  \draw[arr] (b) -- (e);
  \draw[arr] (d.east) -| ++(2.2,0) |- node[pos=0.25,right]{否} (a.east);
\end{tikzpicture}
```

## 4. 树与矩阵布局

```latex
\begin{tikzpicture}[
  level distance=1.2cm,
  level 1/.style={sibling distance=4cm},
  level 2/.style={sibling distance=2cm},
  every node/.style={draw, rounded corners, fill=blue!8}
]
  \node {根}
    child { node {左} child { node {A} } child { node {B} } }
    child { node {右} child { node {C} } };
\end{tikzpicture}
```

`matrix` 库适合分层结构：

```latex
\begin{tikzpicture}
  \matrix[matrix of nodes, nodes={draw, minimum width=1.6cm}, row sep=8mm, column sep=10mm] {
    输入 & 隐藏 & 输出 \\
  };
\end{tikzpicture}
```

## 5. 函数图像（PGFPlots）

```latex
\begin{tikzpicture}
  \begin{axis}[
    width=8cm, height=6cm,
    xlabel={$x$}, ylabel={$y$},
    domain=-3:3, samples=200,
    grid=both, axis lines=middle,
    legend pos=north west
  ]
    \addplot[blue, thick] {x^2 - 2*x + 1};
    \addlegendentry{$x^2-2x+1$}
    \addplot[red, dashed, thick] {sin(deg(x))};
    \addlegendentry{$\sin x$}
  \end{axis}
\end{tikzpicture}
```

常用键：`domain`、`samples`、`xmin/xmax/ymin/ymax`、`restrict y to domain`、`enlarge x limits`、`title`、`ymin`。三角函数用 `sin(deg(x))`，对数 `ln(x)`，指数 `exp(x)`。

### \addplot 表达式语法

`\addplot {…}` 里是 **pgfmath 表达式**，不是 LaTeX 数学模式，不要写反斜杠命令：

| 错误写法 | 正确写法 |
| --- | --- |
| `\ln(1+exp(-x))` | `ln(1+exp(-x))` |
| `\sin(x)` | `sin(deg(x))` |
| `exp(-x)**2` | `exp(-x)^2` |
| `\pi` | `pi` |
| `\frac{a}{b}` | `a/b` |
| `2\cdot x` | `2*x` |

编译器会自动修正 `\ln`、`\exp`、`\sin` 等函数名前的反斜杠、`**`、`\pi`、`\cdot`、`\times`，并在工具结果里说明修正项；但 `\frac`、复杂 LaTeX 结构无法自动转换，仍需改写为 pgfmath 语法。

散点：

```latex
\addplot[only marks, mark=*] coordinates {(1,2) (2,3) (3,5)};
```

多条曲线、柱状图用 `ybar`、`\addplot+[ybar]`。

## 6. 神经网络（neuralnetwork）

```latex
\begin{tikzpicture}
  \node[draw, circle, fill=blue!10] (i1) at (0,1) {$x_1$};
  \node[draw, circle, fill=blue!10] (i2) at (0,-1) {$x_2$};
  \node[draw, circle, fill=orange!20] (h1) at (2,1.5) {};
  \node[draw, circle, fill=orange!20] (h2) at (2,0) {};
  \node[draw, circle, fill=orange!20] (h3) at (2,-1.5) {};
  \node[draw, circle, fill=green!20] (o) at (4,0) {$\hat{y}$};
  \foreach \i in {i1,i2} \foreach \h in {h1,h2,h3} \draw[->] (\i) -- (\h);
  \foreach \h in {h1,h2,h3} \draw[->] (\h) -- (o);
\end{tikzpicture}
```

也可用 `neuralnetwork` 宏包的 `\begin{neuralnetwork}[...]` 环境（更简洁，样式见 `tex/preamble.tex` 示例）。

## 7. 常用技巧

- 全局样式写在 `\tikzset{...}` 或 `\begin{tikzpicture}[...]` 里，避免重复。
- 精确对齐用 `calc`：`($(a)!0.5!(b)$)`、`($(a)+(1,0)$)`。
- 背景层：`\begin{scope}[on background layer] ... \end{scope}`（backgrounds）。
- 装饰：`decoration={brace, amplitude=5pt}` 配合 `decorate`（decorations.pathreplacing）。
- 尺寸控制：`scale=0.8`、`transform shape`、`\resizebox`；过大图优先调字号与 `width`。
- 循环：`\foreach \i in {1,...,5} { ... }`。

## 8. 常见错误

| 报错 | 原因 | 处理 |
| --- | --- | --- |
| `Unknown arrow tip` | 箭头库未加载 | 只能使用 `arrows.meta` 已加载的样式 |
| `No shape named` | 节点尚未定义或拼写不同 | 先定义节点，注意大小写 |
| `Dimension too large` | 坐标/循环数值过大 | 缩小规模或改用 `pgfplots` |
| `TeX capacity exceeded` | 图形太复杂/递归过深 | 简化、减少采样点 |
| `! Package pgfplots Error` | 表达式语法错误 | 检查 `^`、括号、`deg()`，函数不带反斜杠 |
| `Undefined control sequence` 指向 `\addplot` | 表达式里用了 `\ln`、`\sin` 等 LaTeX 命令 | 改成 `ln(...)`、`sin(...)`，幂用 `^` |
| 图被裁剪 | 超出 `standalone` 边界 | 加 `\useasboundingbox` 或调小尺寸 |

## 9. 选择建议

- 简单函数图 → 优先 `math_plot` 工具，参数更少。
- 需要多条曲线、图例、标注 → `latex_render` + PGFPlots。
- 流程图/结构图 → `latex_render` + TikZ。
- 纯静态示意图且需要精细控制 → 也可以直接写 SVG 代码块（` ```svg `）。
