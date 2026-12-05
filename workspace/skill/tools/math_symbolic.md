# math_symbolic

基于 `nerdamer` 的符号计算工具，支持化简、展开、因式分解、解方程、求导、积分、定积分、极限和代入。结果会自动编译成 LaTeX 图显示在对话中。

普通数值计算（加减乘除、求值、核算）请使用 `math_eval`，不要用本工具替代。

## 参数

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `operation` | string | 是 | `simplify` / `expand` / `factor` / `solve` / `diff` / `integrate` / `defint` / `limit` / `substitute` |
| `expression` | string | 是 | 符号表达式或方程，例如 `(x^2-1)/(x-1)`、`x^2-5*x+6=0`；也支持多条赋值语句 |
| `variable` | string | 否 | 自变量或求解变量，默认 `x` |
| `order` | number | 否 | 仅 `diff`：求导阶数，默认 1，最大 10 |
| `lower` | string | 否 | 仅 `defint`：积分下限，可写 `0`、`pi`、`-inf` |
| `upper` | string | 否 | 仅 `defint`：积分上限，可写 `1`、`pi`、`inf` |
| `at` | string | 否 | 仅 `limit`：趋近点，可写 `0`、`pi`、`inf` |
| `substitutions` | object | 否 | 仅 `substitute`：代入表，例如 `{"x":2,"y":"a+1"}` |
| `render` | boolean | 否 | 是否编译成 LaTeX 图，默认 `true`；`false` 时只求解不画图 |

## 多语句与赋值

`expression` 可以用分号或换行拆成多条语句，前面定义的变量会自动代入后面：

```json
{
  "operation": "simplify",
  "expression": "t=1; sigma=1/(1+exp(-z)); L=-t*log(sigma)-(1-t)*log(1-sigma); dLdz=sigma-t",
  "variable": "z"
}
```

规则：

- `simplify` / `expand` / `factor`：逐条计算并返回每个赋值的结果。
- `diff` / `integrate` / `defint` / `limit` / `substitute`：对**最后一条**表达式执行，前面的赋值作为代入条件。
- `solve`：仍按单条方程处理，不会拆分方程中的 `=`。
- 语句之间用 `;` 或换行分隔。

例如对最后一条 `sigma*(1-sigma)` 求导：

```json
{
  "operation": "diff",
  "expression": "sigma=1/(1+exp(-z)); sigma*(1-sigma)",
  "variable": "z"
}
```

## 运算示例

### 化简

```json
{"operation": "simplify", "expression": "(x^2-1)/(x-1)"}
```

结果：`x+1`

### 展开

```json
{"operation": "expand", "expression": "(x+1)^3"}
```

结果：`x^3+3*x^2+3*x+1`

### 因式分解

```json
{"operation": "factor", "expression": "x^2-5*x+6"}
```

结果：`(x-2)*(x-3)`

### 解方程

```json
{"operation": "solve", "expression": "x^2-5*x+6=0"}
```

结果：`x = 3, x = 2`

三角方程可能含整数参数 `_n`，例如 `sin(x)=0` 的解为 `x = _n*pi`。

### 求导

```json
{"operation": "diff", "expression": "x^3+sin(x)"}
```

结果：`3*x^2+cos(x)`

二阶导：

```json
{"operation": "diff", "expression": "x^4", "order": 2}
```

结果：`12*x^2`

### 不定积分

```json
{"operation": "integrate", "expression": "x^2"}
```

结果：`(1/3)*x^3 + C`

### 定积分

```json
{"operation": "defint", "expression": "exp(-x^2)", "lower": "0", "upper": "inf"}
```

结果：`(1/2)*pi^(1/2)`，即 `sqrt(pi)/2`。

优先用原函数 `F(upper)-F(lower)` 得到精确值；无法求出原函数时退回数值积分，并给出说明。

### 极限

```json
{"operation": "limit", "expression": "sin(x)/x", "at": "0"}
```

结果：`1`

### 代入

```json
{"operation": "substitute", "expression": "x^2+y", "substitutions": {"x": 2, "y": 3}}
```

结果：`7`

也支持符号代入：

```json
{"operation": "substitute", "expression": "x^2+y", "substitutions": {"x": "y+1"}}
```

结果：`y^2+3*y+1`

## 返回

成功时工具结果包含：

```
化简结果：x+1
LaTeX：x+1
已显示在对话中（math_id=math_xxx）。不要重复渲染。
```

- 结果默认自动渲染成图片卡片，**不要**再用 `latex_render` 或代码块重复输出同一公式。
- 只需要求解、不需要图片时传 `"render": false`，工具只返回文本结果与 LaTeX，不启动 TeX 编译。
- 结果中的 `math_id` 可通过 `inspect_artifact` / `reuse_artifact` 查看和复用。
- 若含未求出初等原函数、数值近似等情况，会附加“说明”。

失败时返回：

```
符号计算失败：...
```

## 注意

- 表达式使用 nerdamer 语法：`sin(x)`、`cos(x)`、`exp(x)`、`log(x)`（自然对数）、`sqrt(x)`，乘号建议显式写 `*`。
- 常量：`pi`、`e`、`i`；上下限可用 `inf` / `-inf`，内部会转成 `Infinity`。
- `solve` 可能返回含 `_n` 的整数参数解。
- 需要数值结果（例如求某点函数值、矩阵数值运算）时改用 `math_eval`。
- 需要画函数图像时用 `math_plot`；需要排版完整推导时用 `latex_render`。
- 符号计算可能较慢或无法得到闭式解，失败时先检查表达式语法，不要原样重复调用。
