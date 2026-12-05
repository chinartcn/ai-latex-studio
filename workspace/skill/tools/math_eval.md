# math_eval

精确计算数学表达式，适合核算数值、验证公式，不产生图形。

## 参数

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `expression` | string | 是 | 数学表达式 |
| `variables` | object | 否 | 变量表，如 `{"x":2,"y":3.5}` |

## 支持的语法

- 四则运算：`+ - * /`，幂 `^`，取模 `%`
- 阶乘：`5!`
- 括号：`()`、`[]`
- 常量：`pi`、`e`
- 函数：`sin cos tan asin acos atan sinh cosh tanh sqrt abs ln log exp floor ceil round min max pow`
- 变量：通过 `variables` 传入，表达式里直接用名字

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

- 成功：`表达式 = 数值`，有变量时附带变量表。
- 失败：`计算失败：原因`（如语法错误、未知函数、除以零）。

## 注意

- 角度用弧度：`sin(pi/2)`，不是 `sin(90)`。
- 这是数值计算，不做符号化简；需要公式展示请用 `latex_render`。
- 只支持实数；复杂数为 `NaN` 时视为计算失败。
- 浮点误差可能存在，展示时按需四舍五入。
