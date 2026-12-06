# math_eval

基于 `mathjs` 计算数学表达式，适合多步推导、核算数值、验证公式，不产生图形。

## 参数

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `expression` | string | 是 | 数学表达式，或用分号/换行分隔的多条语句 |
| `variables` | object | 否 | 预置变量表，如 `{"x":2,"y":3.5}` |

## 多语句与赋值

用 `;` 或换行分隔多条语句，支持 `name = 表达式` 赋值；后面的语句可以直接使用前面的变量。

```json
{
  "expression": "t = 1; z = 0; sigma = 1/(1+exp(-z)); L = -t*ln(sigma) - (1-t)*ln(1-sigma); dLdz = sigma - t; sigd = sigma*(1-sigma)"
}
```

返回每条赋值的结果：

```
t = 1
z = 0
sigma = 0.5
L = 0.69314718056
dLdz = -0.5
sigd = 0.25
```

也可以只计算最后一行：

```json
{"expression": "x = 2\ny = x^3\nx + y"}
```

```
x = 2
y = 8
x + y = 10
```

## 支持的语法

- 四则运算：`+ - * /`，幂 `^`（也接受 `**`），取模 `%` 或 `mod(a,b)`
- 隐式乘法：`2pi`、`3x`、`2(3+4)`、`(a+b)(c+d)`
- 阶乘：`5!`
- 括号：`()`、`[]`
- 常量：`pi`、`e`、`tau`、`phi`、`inf`、`PI`、`E`
- 三角与双曲：`sin cos tan asin acos atan atan2 sinh cosh tanh asinh acosh atanh cot sec csc`
- 指数对数：`exp expm1 ln log log10 log2 log1p`
- 其他：`sqrt cbrt abs floor ceil trunc round sign min max pow hypot deg rad sigmoid relu`
- 变量：通过 `variables` 预置，或在多语句中赋值
- 科学计数法：`1e-3`、`2.5e6`

## 示例

```json
{"expression": "(3+4)*2^3"}
```

返回：`(3+4)*2^3 = 56`

```json
{"expression": "sqrt(x^2+y^2)", "variables": {"x": 3, "y": 4}}
```

返回：`sqrt(x^2+y^2) = 5（变量：{"x":3,"y":4}）`

```json
{"expression": "sin(pi/2) + 5!"}
```

返回：`sin(pi/2) + 5! = 121`

## 返回

- 单条表达式：`表达式 = 数值`。
- 多条语句：每行 `变量 = 数值`；没有赋值名的语句显示 `表达式 = 数值`。
- 有预置变量时末尾附加变量表。
- 失败：`计算失败：...`，多语句会指出第几条语句出错。

## 注意

- 角度用弧度：`sin(pi/2)`，不是 `sin(90)`。
- 赋值只影响本次计算，不会写入长期记忆或文件。
- 变量名只能由字母、数字、下划线组成，且不能以数字开头。
- 这是数值计算，不做符号化简；需要公式展示请用 `latex_render`。
- 只支持实数；复数、矩阵、带单位的结果会返回不支持提示。
- 结果为 `NaN` 时视为计算失败。
- 浮点误差可能存在，展示时按需四舍五入。

## 常见错误

- **赋值写成 `==`**：本工具的赋值是 `name = 表达式`；`==` 是比较运算。
- **把 `ln` 当以 10 为底**：`ln` / `log` 都是自然对数；常用对数用 `log10`。
- **函数调用漏写括号**：写 `sin(x)`，不要写 `sin x`；乘号建议显式写 `*`。
- **不要传 LaTeX**：`\frac{a}{b}`、`$...$` 都不识别，改用 `a/b`。
