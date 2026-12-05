# math（.math 脚本）

执行 `.math` 脚本（Math DSL），把低级数值计算与高级符号求解放在同一份脚本里。

普通单条数值计算用 `math_eval`；单条符号运算用 `math_symbolic`；需要多步、变量复用、数值与符号混用时用本工具。

## 参数

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `code` | string | 二选一 | `.math` 脚本内容 |
| `file` | string | 二选一 | `workspace/` 内的 `.math` 文件路径 |
| `render` | boolean | 否 | 默认 `false`，只求解不画图；`true` 时只渲染最后一个符号结果 |

`code` 与 `file` 同时提供时使用 `code`。

## 脚本语法

- 每行一条语句，也可以用 `;` 分隔多条。
- 注释：`#` 或 `//` 到行尾。
- 空行忽略。
- 变量赋值：`a = 3`。
- 函数定义：`f(x) = x^2 + 1`，之后可调用 `f(3)`。
- 输出：`print(表达式)`、`show(表达式)`、`display(表达式)`。
- 直接写表达式也会输出结果。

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

- 当前是顺序脚本：支持变量、函数定义、`print`、符号赋值；**暂不支持 `if` / `for` / `while` 控制流**。
- 符号命令使用 nerdamer 语法：`sin(x)`、`exp(x)`、`log(x)`（自然对数）、`sqrt(x)`；乘号建议显式写 `*`。
- 函数定义由 mathjs 执行，仅用于数值调用；符号命令里不会自动展开自定义函数。
- 数值变量名与符号变量同名时，数值会自动代入（当前命令的求解变量除外）。
- 脚本最多 200 条语句。
- 文件大小上限 256KB，必须是 `.math` 后缀。
