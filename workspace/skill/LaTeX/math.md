# 数学公式（KaTeX）

纯公式片段走 KaTeX；TikZ / 完整文档走 TeX 引擎。默认已加载 `amsmath`、`amssymb`、`mathtools`（TeX 引擎侧完整生效，KaTeX 侧只实现常用子集）。

## 0. 本项目内置的 KaTeX

- 版本：KaTeX **0.16.x**，随前端打包（Vite）加载，统一通过 `katex.renderToString` 渲染。
- 支持的分隔符：`$$...$$`、`\[...\]` 按 display 模式；`\(...\)` 按行内模式；语言标签为 `LaTeX` 的围栏块按 display 模式。**消息正文不要用单 `$...$`**（不会被识别为公式；widget 内的 auto-render 才支持 `$...$`）。
- 渲染选项：`throwOnError: false`、`strict: false`、`trust: false`、`output: 'html'`。
  - `throwOnError: false`：解析失败不会白屏，而是把出错片段标红显示，方便定位。
  - `trust: false`：`\href`、`\url`、`\includegraphics`、`\htmlClass` 等「可信命令」被禁用，会以红色命令名显示，不会生成链接或外链图片。
  - `strict: false`：不因排版细节发出警告，但**不代表命令被支持**。
- widget / 悬浮窗里另有 `ore.katex(tex, { displayMode })`（别名 `ore.math`），返回 KaTeX HTML 字符串；HTML 文本里的 `$...$`、`$$...$$` 会自动渲染。
- 宏定义只在**同一条公式内**有效，不会跨 `$$` 块保存。

### 内置能力总览

| 类别 | 常用支持 | 需要走 TeX 引擎 / 不支持 |
| --- | --- | --- |
| 结构 | 分数、根式、上下标、`\left...\right`、`\middle`、`\genfrac`、`\cfrac` | — |
| 环境 | `aligned` `alignedat` `gathered` `cases` `dcases` `rcases` `smallmatrix` `matrix` 系 `array` | `multline`、`eqnarray` |
| display 环境 | `equation` `align` `gather` `alignat` `split`（必须在 `$$` / LaTeX 围栏内） | 不能在行内用 |
| 字体 | `\mathbb` `\mathcal` `\mathfrak` `\mathsf` `\mathtt` `\mathrm` `\mathbf` `\boldsymbol` `\bm` | — |
| 颜色/盒子 | `\color` `\textcolor` `\colorbox` `\fcolorbox` `\boxed` `\fbox` | `\bbox` |
| 删除线 | `\cancel` `\bcancel` `\xcancel` | `\cancelto` |
| 箭头 | `\xrightarrow` `\xleftarrow` `\xleftrightarrow` `\xRightarrow` `\xmapsto` `\xlongequal` | — |
| 标注 | `\overset` `\underset` `\stackrel` `\underbrace` `\overbrace` `\substack` | `\overparen` `\underparen` |
| 宏定义 | `\def` `\gdef` `\edef` `\newcommand` `\renewcommand` `\providecommand` | 不支持跨公式持久化 |
| 其它 | `\cancel`、`\tag`（display）、`\notag`、`\operatorname`、`\mathchoice` | `\DeclareMathOperator` `\label` `\ref` `\unicode` `\multicolumn` `\sideset` `\prescript` `\ce` |

> 判断口诀：**导言级命令（`\usepackage`、`\DeclareMathOperator`、`\label`）KaTeX 基本都不支持**；需要它们时改用 `latex_render`。

## 1. 行内与行间

```latex
行内：\(E=mc^2\)
行间：$$ \int_0^1 x^2\,dx = \frac{1}{3} $$
或 \[ ... \]
```

消息里写 `$$...$$` 会按行间公式渲染；写 `\(...\)` 是行内。**不要用单 `$...$`**，它不会被当成公式。
`equation` / `align` / `gather` 等 display 环境必须放在 `$$...$$`、`\[...\]` 或语言标签为 `LaTeX` 的围栏块里，不能写在行内 `\(...\)` 中。

## 2. 常用环境

```latex
\begin{equation}
  a^2 + b^2 = c^2
\end{equation}

\begin{equation*}
  \text{不编号}
\end{equation*}

\begin{align}
  x &= a + b \\
  y &= c - d
\end{align}

\begin{align*}
  f(x) &= x^2 \\
       &= x \cdot x
\end{align}

\begin{gather}
  a = b \\
  c = d
\end{gather}

\begin{alignat}{2}
  x &= a + b &\quad y &= c + d
\end{alignat}
```

行内需要多行对齐时用 `aligned` / `gathered`，不要用 `align` / `gather`：

```latex
\( \begin{aligned} x &= a+b \\ y &= c+d \end{aligned} \)
```

对齐用 `&`，换行用 `\\`，每行一个对齐点。
`\label` / `\ref` 交叉引用 KaTeX 不支持，需要编号与引用时走 `latex_render`。
`multline`、`eqnarray` KaTeX 不支持，用 `gather` + `split` 或 TeX 引擎替代。

## 3. 分数、根式、上下标

```latex
\frac{a}{b} \dfrac{a}{b} \tfrac{a}{b} \cfrac{1}{1+\cfrac{1}{x}}
\sqrt{x} \sqrt[n]{x}
x_i \quad x^{2n} \quad x_i^2
\sum_{i=1}^{n} \prod_{k=0}^{\infty}
\int_a^b \iint \iiint \oint
\lim_{x\to0} \max_{i} \sup_{n}
```

需要正体微分/常数：`\mathrm{d}x`、`\mathrm{e}`、`\mathrm{i}`。

## 4. 希腊字母与符号

```latex
\alpha \beta \gamma \delta \epsilon \varepsilon \zeta \eta \theta \vartheta
\iota \kappa \lambda \mu \nu \xi \pi \varpi \rho \varrho \sigma \varsigma
\tau \upsilon \phi \varphi \chi \psi \omega
\Gamma \Delta \Theta \Lambda \Xi \Pi \Sigma \Upsilon \Phi \Psi \Omega

\pm \mp \times \div \cdot \ast \star \circ \bullet
\leq \geq \neq \approx \equiv \sim \simeq \cong \propto
\in \notin \subset \supset \subseteq \supseteq \cup \cap \emptyset
\forall \exists \nexists \neg \land \lor \implies \iff
\to \rightarrow \leftarrow \leftrightarrow \Rightarrow \Leftarrow \Leftrightarrow \mapsto
\partial \nabla \infty \hbar \ell
\dots \cdots \vdots \ddots
```

## 5. 定界符

```latex
\left( \frac{a}{b} \right)
\left[ \right] \left\{ \right\} \left| \right\| \left\langle \right\rangle
\left. \frac{d}{dx} \right|_{x=0}
\big( \Big( \bigg( \Bigg(
```

`\left` 与 `\right` 必须成对；不想显示一侧用 `\left.` 或 `\right.`。
需要中间分隔符时用 `\middle|`、`\middle\|`。

## 6. 矩阵

```latex
\begin{matrix} a & b \\ c & d \end{matrix}
\begin{pmatrix} a & b \\ c & d \end{pmatrix}
\begin{bmatrix} a & b \\ c & d \end{bmatrix}
\begin{vmatrix} a & b \\ c & d \end{vmatrix}
\begin{Vmatrix} a & b \\ c & d \end{Vmatrix}
\begin{smallmatrix} a & b \\ c & d \end{smallmatrix}
```

带省略号：

```latex
\begin{bmatrix}
  1 & 0 & \cdots & 0 \\
  0 & 1 & \cdots & 0 \\
  \vdots & \vdots & \ddots & \vdots \\
  0 & 0 & \cdots & 1
\end{bmatrix}
```

`array` 支持 `\hline`，但**不支持 `\multicolumn`**；需要复杂表格请走 `latex_render`。

## 7. 分段函数

```latex
f(x) = \begin{cases}
  x^2, & x \ge 0, \\
  -x,  & x < 0.
\end{cases}
```

KaTeX 还支持 `dcases`（行间大号）和 `rcases`（右侧大括号）：

```latex
f(x) = \begin{dcases}
  \frac{1}{x}, & x \ne 0, \\
  0, & x = 0.
\end{dcases}
```

## 8. 上下标与标注

```latex
\overset{\text{def}}{=} \underset{n\to\infty}{\lim}
\underbrace{a+b}_{c} \overbrace{a+b}^{c}
\cancel{x} \bcancel{x} \xcancel{x}
\boxed{E=mc^2}
\xrightarrow{n\to\infty}
\xrightarrow[\text{下}]{\text{上}}
\hat{x} \bar{x} \vec{x} \tilde{x} \dot{x} \ddot{x}
\overline{AB} \underline{AB}
```

## 9. 文字与间距

```latex
\text{文字} \mathrm{d} \mathbf{x} \mathbb{R} \mathcal{F} \mathfrak{g} \mathsf{T}
\, \; \: \! \quad \qquad \ 
```

公式中不要直接写中文，用 `\text{...}` 包起来；中文是否显示取决于字体配置，见 [tips.md](tips.md)。
`\text` 里可以嵌套 `\textbf`、`\textit`、`\textcolor`，但特殊字符要转义：`\%`、`\&`、`\#`、`\_`。
`\text` 只放文字，不要再嵌套 `$...$` 公式；需要混排就把公式拆到 `\text` 外面。

## 10. 自定义算子

```latex
\operatorname{sgn} \operatorname{tr} \operatorname{diag}
\operatorname*{argmin}_{x} \quad \operatorname*{argmax}_{x}
\mathop{\mathrm{argmax}}\limits_{x}
```

`\DeclareMathOperator` 是 amsmath 的**导言命令**，KaTeX 不支持（会显示红色命令名）。纯公式里直接用 `\operatorname` / `\operatorname*` 即可；确实需要声明式定义时走 `latex_render`。

## 11. 高级写法

### 11.1 公式内自定义宏

```latex
$$
\def\R{\mathbb{R}}
\newcommand{\norm}[1]{\left\lVert #1 \right\rVert}
\providecommand{\abs}[1]{\left\lvert #1 \right\rvert}
\norm{x},\quad x\in\R,\quad \abs{x}
$$
```

- 支持 `\def`、`\gdef`、`\edef`、`\newcommand`、`\renewcommand`、`\providecommand`。
- 宏只在**同一条公式**内有效；不要指望在上一段 `$$` 里定义、下一段继续使用。
- 不要用 `\newcommand` 定义与内置命令同名的宏（如 `\vec`），容易冲突；必要时用 `\renewcommand`。
- 生成代码里拼接 TeX 时，宏参数中的 `#1` 在 JS 字符串里要写成 `#1`（不需要转义），但反斜杠要写成 `\\`。

### 11.2 紧凑排版与巨型运算符

```latex
\sum_{\substack{i=1\\j=2}} x_{ij}
\sum_{\begin{subarray}{l}i=1\\j=2\end{subarray}} x_{ij}
\genfrac{(}{)}{0pt}{}{a}{b}
\cfrac[l]{1}{1+x}
\displaystyle \sum_{i=1}^{n} \quad \textstyle \sum_{i=1}^{n}
\sum\nolimits_{i=1}^{n} \quad \sum\limits_{i=1}^{n}
\mathchoice{D}{T}{S}{SS}
```

### 11.3 箭头与关系标注

```latex
A \xrightarrow[\text{条件}]{\text{变换}} B
A \xleftrightarrow{\text{等价}} B
A \xRightarrow{\text{推出}} B
f \xmapsto{\text{映射}} g
A \xlongequal{\text{def}} B
\overset{\text{def}}{=} \quad \underset{\text{约束}}{\operatorname{argmin}}
\stackrel{\text{记作}}{=}
```

### 11.4 字符级微调与占位

```latex
\mathllap{x}y \quad \mathclap{x} \quad \mathrlap{x}
\smash{x} \quad \smash[b]{x}
\phantom{x} \quad \hphantom{x} \quad \vphantom{x}
\mathstrut x
\raisebox{1ex}{x}
a\kern1em b \quad a\hspace{1em}b
\rule{1em}{1pt}
```

`\mathclap` 常用于把 `\sum` 下方过长的下标压窄：

```latex
\sum_{\mathclap{1\le i\le n}} x_i
```

### 11.5 颜色与盒子

```latex
\color{red} x+y
\textcolor{#ff0000}{x}
\colorbox{yellow}{x}
\fcolorbox{red}{yellow}{x}
\boxed{E=mc^2}
\fbox{x}
```

`\bbox`（KaTeX 不支持）不要用；需要带边框/背景的公式用 `\boxed`、`\fbox`、`\colorbox`、`\fcolorbox`。

### 11.6 字体选择

```latex
\mathrm{Re} \quad \mathit{softmax} \quad \mathbf{W}
\mathbb{R}^{d} \quad \mathcal{L} \quad \mathfrak{g} \quad \mathsf{T} \quad \mathtt{x}
```

- 向量/矩阵用 `\mathbf{W}`（正体粗体）或 `\boldsymbol{\beta}`（斜体粗体）。
- 不要用 `\bm` 以外的方式猜命令；`\bm` 在 KaTeX 0.16 里可用，但优先 `\boldsymbol` 更稳妥。
- 函数名用 `\operatorname{...}`，不要用 `\mathrm{...}` 硬拼多字母（间距会不对）。

### 11.7 多行推导模板

```latex
$$
\begin{aligned}
  \nabla_\theta J(\theta)
    &= \nabla_\theta \mathbb{E}_{x\sim p}[f_\theta(x)] \\
    &= \mathbb{E}_{x\sim p}\big[\nabla_\theta f_\theta(x)\big]
\end{aligned}
$$
```

需要按列对齐（多组等号）用 `alignedat`：

```latex
$$
\begin{alignedat}{2}
  x &= a+b, &\quad y &= c+d, \\
  z &= e+f, &\quad w &= g+h.
\end{alignedat}
$$
```

需要在 display 公式里加编号 / 取消编号：

```latex
$$
\begin{align}
  a &= b \tag{1} \\
  c &= d \notag
\end{align}
$$
```

`\tag` 只能在 display 模式（`$$...$$` / LaTeX 围栏）里用，行内会报 `\tag works only in display equations`。

### 11.8 用 JS 生成 TeX 时的转义

```js
// 正确：反斜杠在 JS 字符串里要双写
const tex = "\\frac{a}{b}";
const radius = 3;
const line = `\\(\\text{半径 } r=${radius}\\)`;   // 变量名不要带反斜杠

// 更稳：用 String.raw，避免 \r \t \b \v 被当成控制字符
const tex2 = String.raw`\frac{1}{1+\cfrac{1}{x}}`;
const tex3 = String.raw`\r{a}`;   // 这里的 \r 是重音命令，不是回车
```

## 12. 常见错误

| 现象 / 报错 | 原因 | 处理 |
| --- | --- | --- |
| `Expected group as argument to '\r'` | 把循环变量/半径写成 `\r`；`\r` 是重音命令（`\r{a}` → å），需要参数 | 变量名**不要带反斜杠**：写 `r` / `R`；正体用 `\mathrm{r}`；循环变量改用 `i/j/k/x/y/z` |
| 变量 `\t` `\b` `\d` `\k` 报错或消失 | 这些也是 LaTeX 重音/命令名，且 KaTeX 并不都支持 | 同上，变量直接写字母；`\v` `\c` `\u` `\H` 也是重音，别当变量名 |
| 生成 TeX 后公式乱掉/换行 | JS 字符串里的 `\r`、`\t`、`\b`、`\v` 是控制字符 | JS 中写 `\\r`、`\\t`，或用 `String.raw` 模板 |
| 命令变成红色文字（如 `\href`、`\includegraphics`、`\htmlClass`） | `trust: false` 禁用了可信命令 | 公式里不要放链接/图片；链接写在正文 Markdown 里，图片用 `save_svg` / 图卡 |
| `Undefined control sequence: \ce` | mhchem 未加载 | 用 `\mathrm{H_2O}`；复杂化学式走 `latex_render` |
| `Undefined control sequence: \bbox` | KaTeX 不支持 `\bbox` | 用 `\colorbox` / `\fcolorbox` / `\boxed` |
| `Undefined control sequence: \sideset` / `\prescript` / `\unicode` / `\multicolumn` | KaTeX 未实现这些命令 | 换写法或走 `latex_render` |
| `Undefined control sequence: \label` / `\ref` | KaTeX 不支持交叉引用 | 需要编号/引用时用 `latex_render` |
| `Undefined control sequence: \DeclareMathOperator` | 这是 amsmath 导言命令 | 改用 `\operatorname` / `\operatorname*` |
| `No such environment: multline` | KaTeX 不支持 `multline` / `eqnarray` | 用 `gather` + `split`，或 `latex_render` |
| `{align} can be used only in display mode` | 在行内 `\(...\)` 里用了 display 环境 | 用 `$$...$$` / `\[...\]` 包住，或改成 `aligned` / `gathered` |
| `\tag works only in display equations` | 行内用了 `\tag` | 放到 `$$...$$` / LaTeX 围栏里 |
| `Expected group after \frac` / `Expected '}'` | 花括号缺失或未闭合 | 检查 `\frac{}{}`、`\sqrt{}`、`\text{}` 成对；公式内不要出现落单 `{` `}` |
| `Expected & or \\ or \cr or \end` | 对齐环境里行列写错 | `align` 每行用 `&` 对齐、`\\` 换行；`array` 记得写列格式 `{cc}` |
| `Extra alignment tab` / `&` 报错 | 非对齐环境里用了 `&` | 换到 `align` / `aligned` / `array`，或去掉 `&` |
| `Missing \right. inserted` / 括号异常 | `\left` 与 `\right` 不成对 | 补齐或写 `\left.` / `\right.` |
| 公式原样显示 / 大片红色 | 用了 KaTeX 不支持的宏或导言命令 | 改用 `latex_render` 走 TeX 引擎 |
| `\text` 里 `%` `&` `#` `_` 报错 | 文本模式特殊字符未转义 | 写成 `\%` `\&` `\#` `\_` |
| 中文不显示或字体怪异 | 公式里直接写中文 / 字体未配置 | 用 `\text{中文}`；大量中文请放在正文，不要塞进公式 |

## 13. 选择哪种方式

- 只含符号、分数、矩阵、分段、常规多行推导 → 直接用 `\(...\)` / `$$...$$` / `\[...\]`，由 KaTeX 渲染。
- 需要自定义宏、颜色、箭头、删除线、紧凑排版 → 也可以用 KaTeX，按第 11 节写法。
- 需要 `\label/\ref`、`\DeclareMathOperator`、`\ce`、`\bbox`、`multline`、`\includegraphics`、TikZ 或完整文档 → 用 `latex_render` 走 TeX 引擎。
- KaTeX 报错时：先看控制台/红色片段，按第 12 节改；改不动就整体转 `latex_render`，不要反复试错。
