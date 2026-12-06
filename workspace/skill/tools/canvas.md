# canvas

用 `@napi-rs/canvas` 在服务端创建位图画布，逐步绘制后输出 PNG 并显示在对话中。默认字体是项目自带的 **Minecraft** 字体。

核心用法：先 `action=create` 建一张空画布，记住 `canvas_id`；之后用 `action=draw` 多次追加图形，画布会保留之前的内容。

## 参数

| 参数 | 说明 |
| --- | --- |
| `action` | `create` / `draw` / `script` / `render` / `save` / `info` / `list` / `delete` |
| `canvas_id` | `create` 返回的画布 id（`cv_xxx`） |
| `width` / `height` | `create` 时的尺寸，默认 800×480，范围 32–2048 |
| `background` | `create` 时的背景色，默认 `#ffffff`；`transparent` 表示透明 |
| `ops` | `draw` 的操作数组 |
| `code` | `script` 的 JS 代码，可直接操作 `ctx` / `canvas` |
| `path` | `save` 的目标路径，默认 `canvas/<canvas_id>.png`，按扩展名支持 png/jpg/webp |
| `title` | 显示标题 |
| `show` | `draw` / `script` 后是否立即显示，默认 `true` |

## 绘制操作

| op | 字段 |
| --- | --- |
| `rect` | `x,y,w,h`；`fill?` `stroke?` `lineWidth?` `radius?` |
| `circle` | `x,y,r`；`fill?` `stroke?` `lineWidth?` |
| `line` | `x,y,x2,y2`；`stroke?` `lineWidth?` `dash?`（如 `[6,4]`） |
| `text` | `text,x,y`；`size?`（默认 24）`font?`（默认 `Minecraft`）`color?` `align?` `baseline?` `maxWidth?` |
| `path` | `d`（SVG path 字符串）；`fill?` `stroke?` `lineWidth?` |
| `image` | `path`（`workspace/` 内图片）`x,y`；`w?` `h?` |
| `background` | `color`，填充整张画布 |
| `clear` | 清空画布 |
| `script` | `code`，直接执行 JS（持久化，渲染时重放） |

颜色支持 `#rrggbb`、`rgba(...)` 等 CSS 颜色。每个操作可加 `alpha`（0–1）。

## 示例

### 1. 创建空画布

```json
{ "action": "create", "width": 640, "height": 360, "background": "#111827" }
```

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

`action=script` 可以访问 `ctx`、`canvas`、`width`、`height`，以及 `ore` 助手：

- `ore.rect(x, y, w, h, opts)`、`ore.circle(x, y, r, opts)`、`ore.line(x1, y1, x2, y2, opts)`
- `ore.text(text, x, y, opts)`、`ore.path(d, opts)`、`ore.image(path, x, y, w, h)`（支持 `await`）
- `ore.clear()`、`ore.background(color)`、`ore.op(op)`、`ore.loadImage(path)`

```json
{
  "action": "script",
  "canvas_id": "cv_1a2b3c4d5e6f",
  "code": "ore.rect(20, 20, 160, 80, { fill: '#4e79a7', radius: 12 }); ore.text('Hello', 40, 70, { size: 28, color: '#fff' }); await ore.image('images/logo.png', 220, 20, 80, 80);"
}
```

脚本会作为 `script` 操作持久化，之后 `render` / `save` 时按顺序重放；单次脚本最多 20000 字符。

### 4. 保存为图片

```json
{ "action": "save", "canvas_id": "cv_1a2b3c4d5e6f", "path": "canvas/level.png" }
```

保存到 `workspace/canvas/level.png`；`path` 也可以写成 `exports/level.jpg`、`exports/level.webp`，按扩展名编码。

### 5. 只渲染不修改

```json
{ "action": "render", "canvas_id": "cv_1a2b3c4d5e6f", "title": "关卡示意图" }
```

## 说明

- 画布以操作序列持久化在 `data/canvases/<id>.json`，服务重启后仍可继续绘制；`script` 操作同样会保存并在渲染时重放。
- 每次 `draw`/`script`/`render` 会重新渲染 PNG 到 `workspace/canvas/<id>.png`，并更新对话中同一张图片卡片（不会重复插入）。
- `save` 可另存到任意 `workspace/` 子路径，支持 PNG / JPEG / WebP。
- 默认字体 `Minecraft`；`Minecraft Ten` 可用于标题类文字。中文字符会自动回退到系统字体。
- `image` 与 `ore.image` / `ore.loadImage` 支持 workspace 相对路径或本机绝对路径（最大 40MB）。
- 单次最多 200 个操作，单张画布最多 5000 个操作；保存路径限制在 `workspace/` 内。
- 也提供 HTTP API 与 `ore.canvas`，见 [ore-api.md](ore-api.md#87-服务端画布napi-rs-canvas)。
