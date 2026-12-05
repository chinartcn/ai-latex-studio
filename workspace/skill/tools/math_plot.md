# math_plot

用 PGFPlots 在本地绘制一元函数图像，编译成矢量 SVG 显示在对话里。适合函数走势、极值、交点。

## 参数

| 参数 | 类型 | 必填 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| `expression` | string | 是 | — | 以 `x` 为自变量的表达式 |
| `xmin` | number | 否 | -5 | x 轴最小值 |
| `xmax` | number | 否 | 5 | x 轴最大值（需大于 `xmin`，跨度 ≤ 200） |
| `ymin` | number | 否 | 自动 | y 轴最小值 |
| `ymax` | number | 否 | 自动 | y 轴最大值 |
| `title` | string | 否 | 无 | 图标题 |
| `samples` | number | 否 | 220 | 采样点数，20–800 |

## 表达式规则

- 只能包含 `x`、数字、`+ - * / ^`、括号、逗号与常见函数。
- 函数：`sin cos tan asin acos atan ln log exp sqrt abs`，常量 `pi`。
- 必须包含自变量 `x`。
- 可以写 LaTeX 风格函数名（`\sin`、`\pi`），会自动去掉反斜杠。
- `log(x)` 会自动改写成 PGFPlots 支持的 `ln(x)`。
- 支持省略乘号：`2x`、`2sin(x)`、`x(x+1)`、`(x+1)(x-1)` 会自动补 `*`。
- 有理函数的极点会自动裁剪纵坐标，避免 `Dimension too large`。

## 示例

```json
{"expression": "x^2-2*x+1", "xmin": -2, "xmax": 4, "title": "抛物线"}
```

```json
{"expression": "sin(x)", "xmin": -6.28, "xmax": 6.28, "samples": 400}
```

```json
{"expression": "exp(-x^2)", "xmin": -3, "xmax": 3, "ymin": 0, "ymax": 1.2}
```

## 返回

- 成功：`已绘制并显示函数 y=...（x ∈ [a,b]，math_id=math_xxx）。不要重复绘制同一函数。`
- 参数错误：`表达式里需要包含自变量 x` / `xmax 必须大于 xmin` / `x 轴范围不能超过 200`。
- 编译失败：`函数绘图编译失败：...` + 日志。

## 注意

- 三角函数按弧度计算（内部已设 `trig format plots=rad`）。
- 只支持一元显函数；隐函数、参数方程、多条曲线请用 `latex_render` + PGFPlots。
- 函数在区间内有间断/渐近线时，建议设 `ymin/ymax` 限制纵轴。
- 同一函数不要重复绘制；需要修改时用新的参数重新调用即可。
- 需要把图保存为文件或嵌入 `render_ui` 时，用 `save_svg({ id: "math_xxx", path: "figures/plot.svg" })`。
