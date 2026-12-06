# canvas

用 `@napi-rs/canvas` 在服务端创建位图画布。`create` 会立即在对话中显示一块画板，后续 `draw` / `script` 会实时刷新同一块画板。默认字体是项目自带的 **Minecraft** 字体。

核心用法：先 `action=create` 建画布并显示画板，记住 `canvas_id`；之后用 `action=draw` 多次追加图形，画布会保留之前的内容。显示过程不会写本地文件，只有 `action=save` 才保存图片。在新会话中再次操作同一画布时，旧会话里的画板会自动折叠，并在当前会话显示新画板。

## 参数

| 参数 | 说明 |
| --- | --- |
| `action` | `create` / `draw` / `script` / `run` / `def` / `vars` / `read` / `render` / `save` / `info` / `list` / `delete` |
| `canvas_id` | `create` 返回的画布 id（`cv_xxx`） |
| `width` / `height` | `create` 时的尺寸，默认 800×480，范围 32–2048 |
| `background` | `create` 时的背景色，默认 `#ffffff`；`transparent` 表示透明 |
| `ops` | `draw` 的操作数组；也接受 JSON 字符串、`{rect:{...}}` 形式，需每个操作带 `op` |
| `vars` | 画布变量对象，如 `{"primary":"#e11d48","r":120}`；`action=vars` 时设置，值为 `null` 删除 |
| `code` | `script` 的 JS / DSL 代码，可直接操作 `ctx` / `canvas` |
| `path` | `save` 的目标路径，默认 `canvas/<canvas_id>.png`；`run` 时为 `.canvas` 文件路径 |
| `name` | `def` 的图形名，如 `apple` |
| `params` | `def` 的参数列表，如 `"x, y, scale = 1"` |
| `body` | `def` 的绘制代码；传 `null` 删除该图形 |
| `title` | 显示标题 |
| `show` | `draw` / `script` / `run` / `read` 后是否显示，默认 `true` |

## 绘制操作

| op | 字段 |
| --- | --- |
| `rect` | `x,y,w,h`；`fill?` `stroke?` `lineWidth?` `radius?` |
| `circle` | `x,y,r`；`fill?` `stroke?` `lineWidth?` |
| `ellipse` | `x,y,w,h`（`x,y` 为左上角）或 `cx,cy,rx,ry`；`fill?` `stroke?` `lineWidth?` |
| `line` | `x,y,x2,y2`；`stroke?` `lineWidth?` `dash?`（如 `[6,4]`） |
| `bezier` | 三次贝塞尔：`points:[[x1,y1],[c1x,c1y],[c2x,c2y],[x2,y2]]`，或 `x1,y1,c1x,c1y,c2x,c2y,x2,y2`；`stroke?` `fill?` |
| `spline` / `curve` | 经过所有点的平滑多点曲线：`points`；`closed?` `tension?`（默认 1）`fill?` `stroke?` |
| `polygon` | `points`（`[[x,y],...]`）；闭合；`fill?` `stroke?` `lineWidth?` |
| `polyline` | `points`（`[[x,y],...]`）；不闭合；`stroke?` `lineWidth?` |
| `arc` | `x,y,r`；`start?` `end?`（弧度）`pie?` `anticlockwise?`；`fill?` `stroke?` |
| `star` | `x,y,outerR`；`points?`（默认 5）`innerR?` `rotation?` `fill?` `stroke?` |
| `plot` | `expression`（如 `sin(x)`）；`variable?`（默认 `x`）`xmin?`（-10）`xmax?`（10）`ymin?` `ymax?` `samples?`（400）`x?` `y?` `w?` `h?` `stroke?`/`color?` `lineWidth?` `dash?`；`curves:[{expression,color?},...]` 画多条彩色曲线；自动确定纵轴范围 |
| `implicit` | `expression`（如 `x^2+y^2=1`）；`variable?`（固定 `y`）`xmin?` `xmax?` `ymin?` `ymax?` `samples?`（300）`colors?` `stroke?`；用 nerdamer 解出分支绘制二维隐式曲线 |
| `text` | `text,x,y`；`size?`（默认 24）`font?`（默认 `Minecraft`）`color?` `align?` `baseline?` `maxWidth?` |
| `path` | `d`（SVG path 字符串）；`fill?` `stroke?` `lineWidth?` |
| `image` | `path`（`workspace/` 内路径、本机绝对路径、`http(s)` 图片 URL 或 `data:image` base64）`x,y`；`w?` `h?` |
| `background` | `color`，填充整张画布 |
| `clear` | 清空画布 |
| `script` | `code`，执行 JS / DSL（持久化，渲染时重放） |
| `call` / `shape` | `name`：调用 `action=def` 定义的图形；`args?`（默认 `[]`） |

颜色支持 `#rrggbb`、`rgba(...)` 等 CSS 颜色。每个操作可加 `alpha`（0–1）。

## 变量

用 `action=vars` 定义或更新画布变量，之后 `ops` 里可用 `"{{名称}}"` 或 `"$名称"` 引用。变量在渲染时解析，所以修改变量并重绘后，已有图形也会跟着更新。

```json
{ "action": "vars", "canvas_id": "cv_xxx", "vars": { "primary": "#e11d48", "radius": 120 } }
```

```json
{
  "action": "draw",
  "canvas_id": "cv_xxx",
  "ops": [
    { "op": "circle", "x": 320, "y": 240, "r": "{{radius}}", "fill": "$primary" }
  ]
}
```

脚本中也可以读写变量：

```js
setVar('primary', '#e11d48');
circle(320, 240, 100, { fill: vars.primary });
```

## 定义可复用图形

用 `action=def` 把一组绘制保存成命名图形，之后可在 `ops` 或脚本里反复调用：

```json
{
  "action": "def",
  "canvas_id": "cv_xxx",
  "name": "apple",
  "params": "x, y, s = 1",
  "body": "circle(x, y, 40*s, { fill: '#e11d48' }); line(x, y-35*s, x+8*s, y-60*s, { stroke: '#7c4a1e', lineWidth: 6 });"
}
```

```json
{
  "action": "draw",
  "canvas_id": "cv_xxx",
  "ops": [
    { "op": "call", "name": "apple", "args": [120, 160, 1] },
    { "op": "call", "name": "apple", "args": [280, 160, 0.7] }
  ]
}
```

```js
// script 里直接调用
apple(120, 160, 1);
```

图形定义持久化在画布中，服务重启后仍可用；`body` 传 `null` 可删除。只传 `name` 可查看已有定义，不传 `name` 则列出全部图形。定义里可以调用其他图形、使用变量和 `if` / `for` 等控制流。

## .canvas 绘图 DSL

`.canvas` 文件在前端 JavaScript 的基础上增加了 `def` 与 `import`：

- `def name(参数) { ... }`：定义图形函数。
- `import "other.canvas"`：引入另一个 `.canvas` 文件，路径相对当前文件，也可从 workspace 根目录查找；只允许 `.canvas`，重复导入会自动去重。被导入文件的顶层代码也会内联执行。
- `import "lib/curves.math"`：引入 `.math` 文件导出的函数（优先使用 `export def`；没有 `export def` 时导出所有顶层 `def`），之后可直接按函数名调用，返回值可以是数字或点数组。
- 其余是标准 JS：`let` / `const`、`if` / `for` / `while`、函数、数组、对象、算术与 `Math` 等。

`workspace/canvas/shapes/fruit.canvas`：

```js
def apple(x, y, s = 1) {
  circle(x, y, 40 * s, { fill: '#e11d48' });
  line(x, y - 35 * s, x + 8 * s, y - 60 * s, { stroke: '#7c4a1e', lineWidth: 6 });
}
```

`workspace/canvas/shapes/scene.canvas`：

```js
import "fruit.canvas";

const colors = ['#e11d48', '#f59e0b', '#22c55e'];
for (let i = 0; i < colors.length; i++) {
  const x = 120 + i * 160;
  circle(x, 80, 30, { fill: colors[i] });
  if (i % 2 === 0) {
    apple(x, 200, 0.9);
  }
}
```

运行：

```json
{ "action": "run", "canvas_id": "cv_xxx", "path": "canvas/shapes/scene.canvas" }
```

`run` 会把编译后的代码作为 `script` 操作写入画布，之后 `render` / `save` 都会重放。`.canvas` 里的 `def` 只在本次运行内有效；需要跨多次调用复用时，用 `action=def` 定义到画布中。

### .canvas 调用 .math

`workspace/math/lib/curves.math`：

```text
export def curvePoints(n) {
  return sample("sin(x)", -3, 3, n)
}

export def g(x) {
  return x^2 + 1
}
```

`workspace/canvas/scene.canvas`：

```js
import "../../math/lib/curves.math";

const pts = curvePoints(60).map(([x, y]) => [320 + x * 70, 200 - y * 70]);
spline(pts, { stroke: '#2563eb', lineWidth: 3 });
text('g(2) = ' + g(2), 20, 30, { size: 18 });
```

路径相对当前 `.canvas` 文件。`.math` 有 `export def` 时只暴露这些函数；没有 `export def` 时所有顶层 `def` 都可调用。`.math` 的 `sample` / `linspace` / `point` 可直接用来生成点集。导出函数名不能与画布内置函数（如 `rect`、`line`、`plot`、`text`）重名。

## 示例

### 1. 创建画布并显示画板

```json
{ "action": "create", "width": 640, "height": 360, "background": "#111827" }
```

创建完成后对话中会立即出现一块空画板，后续操作都会刷新它。

### 2. 后续绘制（可多次调用）

```json
{
  "action": "draw",
  "canvas_id": "cv_1a2b3c4d5e6f",
  "title": "关卡示意图",
  "ops": [
    { "op": "rect", "x": 40, "y": 40, "w": 220, "h": 120, "fill": "#374151", "radius": 10 },
    { "op": "circle", "x": 420, "y": 120, "r": 60, "fill": "#f59e0b" },
    { "op": "text", "text": "Start", "x": 60, "y": 110, "size": 32, "color": "#ffffff" },
    { "op": "line", "x": 260, "y": 100, "x2": 360, "y2": 120, "stroke": "#9ca3af", "lineWidth": 3, "dash": [8, 6] }
  ]
}
```

### 3. 直接执行 JS 绘制

`action=script` 可以访问 `ctx`、`canvas`、`width`、`height`，以及 `ore` 助手。图形函数也可以直接调用，无需 `ore.` 前缀：

- `ore.rect(x, y, w, h, opts)`、`ore.circle(x, y, r, opts)`、`ore.ellipse(x, y, w, h, opts)`、`ore.line(x1, y1, x2, y2, opts)`
- `ore.bezier(x1, y1, c1x, c1y, c2x, c2y, x2, y2, opts)` 或 `ore.bezier(points, opts)`：三次贝塞尔曲线
- `ore.spline(points, opts)` / `ore.curve(points, opts)`：经过所有点的平滑多点曲线
- `ore.polygon(points, opts)`、`ore.polyline(points, opts)`、`ore.arc(x, y, r, start, end, opts)`、`ore.star(x, y, outerR, opts)`
- `ore.call(name, ...args)`：调用 `action=def` 定义的图形（也可直接写 `apple(120, 160)`）
- `ore.plot(expression, opts)`：绘制 `y=f(x)`，例如 `ore.plot('sin(x)', { xmin: -Math.PI*2, xmax: Math.PI*2, color: '#2563eb' })`
- `ore.implicit(equation, opts)`：绘制隐式曲线，例如 `ore.implicit('x^2+y^2=1', { xmin: -2, xmax: 2, color: '#ef4444' })`
- 表达式优先用 mathjs 求值；mathjs 不支持时自动回退 nerdamer（如 `diff`、`integrate`、`gamma` 等）
- `ore.text(text, x, y, opts)`、`ore.path(d, opts)`、`ore.image(path, x, y, w, h)`（支持 `await`）
- `ore.clear()`、`ore.background(color)`、`ore.op(op)`、`ore.loadImage(path)`
- `vars.名称`、`setVar(名称, 值)`、`getVar(名称)`：画布变量读写（`setVar` 会持久化）

`draw` 是可调用的命名空间：`draw({ op:'rect', ... })` 和 `draw.rect(...)`、`draw.line(...)` 都可用。

直接调用示例（`ore.` 前缀可省略）：

```js
background('#111827');
rect(40, 40, 200, 100, { fill: '#22c55e', radius: 12 });
circle(320, 90, 50, { fill: '#3b82f6' });
star(450, 90, 45, { points: 6, fill: '#eab308' });
text('Hello', 40, 190, { size: 32, color: '#fff' });
```

```json
{
  "action": "script",
  "canvas_id": "cv_1a2b3c4d5e6f",
  "code": "ore.rect(20, 20, 160, 80, { fill: '#4e79a7', radius: 12 }); ore.text('Hello', 40, 70, { size: 28, color: '#fff' }); await ore.image('images/logo.png', 220, 20, 80, 80);"
}
```

脚本会作为 `script` 操作持久化，之后 `render` / `save` 时按顺序重放；单次脚本最多 200000 字符。

#### 循环 JIT

脚本（含 `.canvas` 里的 `for` / `while`、`.math` 点集调用）在首次渲染时会执行一次并**录制**生成的 op；之后变量（`vars`）与图形定义（`defs`）不变时，直接重放录制结果，不再重跑循环和 `.math` 计算，`render` / `save` 明显更快。

- 修改画布变量或图形定义会自动失效并重新录制。
- 脚本直接操作 `ctx` / `canvas`、调用 `setVar`、使用 `Math.random` / `Date.now` / `performance.now` 时不启用缓存，保持每次重放的实时行为。
- 单次录制超过 20000 个 op 时只用于本次绘制，不长期缓存，避免占用过多内存。
- 修改被 `import` 的 `.math` 文件后，需要重新 `run` 一次 `.canvas` 才能看到新结果。

### 4. 保存为图片

```json
{ "action": "save", "canvas_id": "cv_1a2b3c4d5e6f", "path": "canvas/level.png" }
```

保存到 `workspace/canvas/level.png`；`path` 也可以写成 `exports/level.jpg`、`exports/level.webp`，按扩展名编码。

### 5. 读取画布

```json
{ "action": "read", "canvas_id": "cv_1a2b3c4d5e6f", "title": "当前画布" }
```

直接从内存中的操作序列渲染并显示，不需要先保存到本地再读取；`show:false` 时只返回尺寸与 PNG 大小。

### 6. 只渲染不修改

```json
{ "action": "render", "canvas_id": "cv_1a2b3c4d5e6f", "title": "关卡示意图" }
```

## 说明

- 画布以操作序列持久化在 `data/canvases/<id>.json`，服务重启后仍可继续绘制；`script` 操作、`vars` 与 `def` 图形定义同样会保存并重放。
- `.canvas` / `.math` 文件与 `import` 只能读取 `workspace/` 内的文件，避免越界访问。
- `create` 后画板固定在对话中，`draw` / `script` / `read` 都会更新同一块画板；画板每 1.5 秒检查一次版本，因此 `ore.canvas.draw` 等外部修改也会自动刷新。
- 显示与 `read` 不会写入 workspace；只有 `save` 才会保存图片文件。
- 默认字体 `Minecraft`；`Minecraft Ten` 可用于标题类文字。中文字符会自动回退到系统字体。
- `image` 与 `ore.image` / `ore.loadImage` 支持 workspace 相对路径、本机绝对路径、`http(s)` 图片 URL 与 `data:image` base64（最大 40MB）；远程图片会在内存中缓存 10 分钟，避免每次重绘都重新下载。
- 单次最多 200 个操作，单张画布最多 5000 个操作；保存路径限制在 `workspace/` 内。
- `@napi-rs/canvas` 为可选依赖并延迟加载；缺少当前平台原生绑定时会自动尝试 `canvas`（node-canvas）或 `@irithell-js/canvas-termux`。都没有时服务仍可启动，仅画布工具返回安装提示。
- Termux（含 32 位）可安装 `@irithell-js/canvas-termux`（会自动准备 cairo/pango 并隔离编译），或手动安装系统依赖后 `npm i canvas`。
- 后端兼容 `rect` / `circle` / `ellipse` / `line` / `bezier` / `spline` / `curve` / `polygon` / `polyline` / `arc` / `star` / `plot` / `implicit` / `text` / `image` / `path` / `call`；node-canvas 没有 Path2D 时会用内置 SVG path 解析器，path 内的椭圆/旋转 arc 会提示改用 C/Q 路径。
- 也提供 HTTP API 与 `ore.canvas`，见 [ore-api.md](ore-api.md#87-服务端画布napi-rs-canvas)。
