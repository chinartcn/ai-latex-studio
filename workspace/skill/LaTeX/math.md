# 数学公式

默认已加载 `amsmath`、`amssymb`、`mathtools`。纯公式片段走 KaTeX，TikZ/完整文档走 TeX 引擎。

## 1. 行内与行间

```latex
行内：$E=mc^2$ 或 \(E=mc^2\)
行间：$$ \int_0^1 x^2\,dx = \frac{1}{3} $$
或 \[ ... \]
或 \begin{equation} ... \end{equation}
```

消息里写 `$$...$$` 会按行间公式渲染；写 `\(...\)` 是行内。

## 2. 常用环境

```latex
\begin{equation}
  \label{eq:main}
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

\begin{split}
  ...
\end{split}

\begin{multline}
  ...
\end{multline}
```

对齐用 `&`，换行用 `\\`。`align` 中每行一个 `&` 对齐点。

## 3. 分数、根式、上下标

```latex
\frac{a}{b} \dfrac{a}{b} \tfrac{a}{b}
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

## 6. 矩阵

```latex
\begin{matrix} a & b \\ c & d \end{matrix}
\begin{pmatrix} a & b \\ c & d \end{pmatrix}
\begin{bmatrix} a & b \\ c & d \end{bmatrix}
\begin{vmatrix} a & b \\ c & d \end{vmatrix}
\begin{Vmatrix} a & b \\ c & d \end{Vmatrix}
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

## 7. 分段函数

```latex
f(x) = \begin{cases}
  x^2, & x \ge 0, \\
  -x,  & x < 0.
\end{cases}
```

## 8. 上下标与标注

```latex
\overset{\text{def}}{=} \underset{n\to\infty}{\lim}
\underbrace{a+b}_{c} \overbrace{a+b}^{c}
\cancel{x} \bcancel{x} \xcancel{x}   % cancel 宏包
\boxed{E=mc^2}
\xrightarrow{n\to\infty}
\hat{x} \bar{x} \vec{x} \tilde{x} \dot{x} \ddot{x}
\overline{AB} \underline{AB}
```

## 9. 文字与间距

```latex
\text{文字} \mathrm{d} \mathbf{x} \mathbb{R} \mathcal{F} \mathfrak{g} \mathsf{T}
\, \; \: \! \quad \qquad \ 
```

公式中不要直接写中文（KaTeX 可能不识别），用 `\text{...}` 包起来；中文是否显示取决于字体配置，见 [tips.md](tips.md)。

## 10. 自定义算子

```latex
\DeclareMathOperator{\argmax}{arg\,max}
\DeclareMathOperator*{\argmin}{arg\,min}
\operatorname{sgn} \operatorname{tr} \operatorname{diag}
```

## 11. 常见错误

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| 公式原样显示 | 使用了 KaTeX 不支持的宏 | 改用 `latex_render` 走 TeX 引擎 |
| `Missing $ inserted` | 在数学环境里写了文本命令 | 用 `\text{}` |
| 括号大小异常 | 未用 `\left \right` | 加 `\left( ... \right)` |
| `mismatched environment` | 环境名写错或未闭合 | 检查 `\begin`/`\end` 成对 |
| 多行公式不换行 | 用了 `equation` | 改用 `align` / `gather` |
| `&` 报错 | 在非对齐环境用了 `&` | 换到 `align` 或去掉 |

## 12. 选择哪种方式

- 只含符号、分数、矩阵、分段 → 直接用 `$...$` / `$$...$$`，由 KaTeX 渲染。
- 含 `\begin{align}`、`\tag`、`\boxed`、复杂宏 → 也可先用 KaTeX，报错再转 `latex_render`。
- 需要在公式里画图、加 TikZ 标注 → `latex_render`。
