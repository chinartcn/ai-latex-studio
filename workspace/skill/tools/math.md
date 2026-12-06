# math（.math 脚本）

执行 `.math` 脚本（Math DSL），把低级数值计算与高级符号求解放在同一份脚本里。

普通单条数值计算用 `math_eval`；单条符号运算用 `math_symbolic`；需要多步、变量复用、数值与符号混用时用本工具。

## 参数

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `code` | string | 二选一 | `.math` 脚本内容 |
| `file` | string | 二选一 | `workspace/` 内的 `.math` 文件路径 |
| `render` | boolean | 否 | 默认 `false`，只求解不画图；`true` 时只渲染最后一个符号结果 |
| `timeout` | number | 否 | 执行超时（秒），默认 30，范围 0.5–600 |

`code` 与 `file` 同时提供时使用 `code`。

## 脚本语法

- 每行一条语句，也可以用 `;` 分隔多条。
- 注释：`#` 或 `//` 到行尾。
- 空行忽略。
- 变量赋值：`a = 3`。
- 函数定义：`f(x) = x^2 + 1`，之后可调用 `f(3)`。
- 输出：`print(表达式)`、`show(表达式)`、`display(表达式)`。
- 直接写表达式也会输出结果。
- 控制流：`if / else if / else`、`for`、`while`、`break`、`continue`（见下文）。

### 数值示例

```text
a = 3
b = 4
c = sqrt(a^2 + b^2)
print(c)

k = 2
f(x) = k*x^2
print(f(3))
```

输出：

```
L1: a = 3
L2: b = 4
L3: c = 5
L4: c = 5
L5: k = 2
L6: 定义函数 f(x)
L7: f(3) = 18
```

## 控制流

### if / else

条件用 mathjs 表达式，支持 `== != < > <= >=`、`&&`、`||`、`!`：

```text
if x > 0 {
  print(1)
} else if x == 0 {
  print(2)
} else {
  print(3)
}
```

花括号必须写；单行写法 `if x > 0 { print(1) }` 也支持。

### for

两种写法，均包含终点，可选 `step`：

```text
sum = 0
for i = 1 to 5 {
  sum = sum + i
}
print(sum)

for i in 0..10 step 2 {
  print(i)
}
```

### while / break / continue

```text
i = 0
while i < 10 {
  i = i + 1
  if i == 3 {
    continue
  }
  if i >= 6 {
    break
  }
  print(i)
}
```

- `break` 跳出最近一层循环，`continue` 进入下一轮。
- 循环体内只有显式 `print(...)` 会输出，循环里的赋值/表达式不会逐条打印（避免几万行刷屏）。
- 只有赋值/数值表达式的 `for` 循环会自动 JIT 成原生 JS，大循环快很多（约百倍）；含 `print`、`if`、符号命令等写法会自动回退到解释执行。
- 循环最多执行 200000 次，脚本最多 5000000 个执行步骤或 30 秒（可用 `timeout` 调整，最大 600 秒）；输出返回前 200 行，超出部分自动写入 `workspace/math_output/*.txt`，可用 `fs_read` 查看。

## 符号命令

| 命令 | 用法 | 说明 |
| --- | --- | --- |
| `simplify` | `simplify(表达式)` | 化简 |
| `expand` | `expand(表达式)` | 展开 |
| `factor` | `factor(表达式)` | 因式分解 |
| `solve` | `solve(方程, 变量?)` | 解方程，变量默认 `x` |
| `diff` | `diff(表达式, 变量?, 阶数?)` | 求导 |
| `integrate` | `integrate(表达式, 变量?)` | 不定积分，自动加 `+ C` |
| `defint` | `defint(表达式, 变量, 下限, 上限)` 或 `defint(表达式, 下限, 上限)` | 定积分 |
| `limit` | `limit(表达式, 变量, 趋近点)` 或 `limit(表达式, 趋近点)` | 极限 |
| `subst` / `substitute` | `subst(表达式, 变量, 值)` | 代入 |

上下限和趋近点可写 `0`、`pi`、`inf`、`-inf`。

### 符号示例

```text
simplify((x^2-1)/(x-1))
expand((x+1)^3)
factor(x^2-5*x+6)
solve(x^2-5*x+6=0, x)
diff(x^3+sin(x), x)
integrate(x^2, x)
defint(exp(-x^2), x, 0, inf)
limit(sin(x)/x, 0)
```

## 数值与符号混用

数值变量会自动代入符号命令；当前命令的变量本身不会被代入。

```text
k = 3
diff(k*x^3, x)
```

输出：

```
L1: k = 3
L2: 求导：9*x^2
```

符号结果可以赋值给变量，后续继续使用（`solve` 的结果不能赋值）：

```text
d = diff(x^3, x)
integrate(d, x)
```

输出：

```
L1: d = 3*x^2
L2: 积分：x^3 + C
```

## 文件模式

把脚本保存为 `workspace/scripts/demo.math`，然后调用：

```json
{"file": "scripts/demo.math"}
```

也支持 `{"file": "scripts/demo.math", "render": true}`。

## 渲染

- 默认 `render:false`：只返回每行结果，不启动 TeX，适合只求解。
- `render:true`：只把**最后一个符号结果**编译成图片卡片，返回 `math_id`；不会重复渲染前面的结果。
- 需要单独渲染某条结果时，再调用 `latex_render` 或 `math_symbolic`。

## 返回

```
L1: k = 3
L2: 求导：9*x^2
（render=false：只求解，未画图）
```

出错时会指出行号与原语句：

```
Math 脚本执行失败：第 2 行「unknown + 1」：Undefined symbol unknown
```

## 注意

- 支持变量、函数定义、`print`、符号赋值，以及 `if / for / while` 控制流。
- 符号命令使用 nerdamer 语法：`sin(x)`、`exp(x)`、`log(x)`（自然对数）、`sqrt(x)`；乘号建议显式写 `*`。
- 函数定义由 mathjs 执行，仅用于数值调用；符号命令里不会自动展开自定义函数。
- 数值变量名与符号变量同名时，数值会自动代入（当前命令的求解变量除外）。
- `timeout`：自定义执行超时（秒），默认 30，范围 0.5-600；循环较多时可适当调大。
- 脚本最多 5000000 个执行步骤或 30 秒；循环最多 200000 次；输出返回前 200 行，超出部分写入 `workspace/math_output/*.txt`。
- 文件大小上限 256KB，必须是 `.math` 后缀。
