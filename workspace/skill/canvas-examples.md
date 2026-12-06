# 画布示例（canvas examples）

本文件用于快速生成 `canvas` 工具的绘制内容，提供 27 个 `ops` 绘制示例和 14 个画板 JS 函数调用示例，覆盖苹果、香蕉、梨子、几何体、图表、图标等。所有示例均基于项目当前支持的画布操作与图形函数，需要绘制画布时按需查阅。

## 使用方式

1. **先创建画布**：

```json
{ "action": "create", "width": 640, "height": 480, "background": "#f8fafc", "title": "示例" }
```

2. **再追加绘制**：把下文的 `ops` 放进 `draw` 调用，`canvas_id` 换成上一步返回的 `cv_xxx`：

```json
{ "action": "draw", "canvas_id": "cv_xxx", "ops": [{ "op": "rect", "x": 10, "y": 10, "w": 100, "h": 60, "fill": "#2563eb" }] }
```

3. **或直接执行 JS**：把「函数调用示例」放进 `script`：

```json
{ "action": "script", "canvas_id": "cv_xxx", "code": "..." }
```

通用约定：

- 颜色支持 `#rrggbb`、`rgba(...)`、`hsl(...)`。
- 每个操作可加 `alpha`（0–1）；单次最多 200 个操作。
- 默认字体为内置 `Minecraft`，`font` 可改为 `Minecraft Ten`。
- 坐标原点在左上角，`x` 向右、`y` 向下。

## 示例文件（已落地为 .canvas）

本文件的示例已全部生成可运行的 `.canvas` 文件，位于 `workspace/skill/canvas-examples/`：

- `ops/*.canvas`：一、ops 绘制示例（27 个，每个文件是一段 `[...].forEach(draw)`）。
- `script/*.canvas`：二、画板函数调用示例（16 个，包含棋盘格、螺旋线、时钟、李萨如、定义苹果等）。
- `garden.canvas` + `garden/flower.canvas`：`.canvas` 文件与 `import` 示例。
- `math-scene.canvas` + `math/curves.math`：`.canvas` 调用 `.math` 计算点示例。
- `mix/*.canvas` + `mix/*.math`：5 个 `.math` 与 `.canvas` 混合示例——心形 `heart`、玫瑰线 `rose`、双函数叠加 `functions`、正态分布 `normal`、李萨如 `lissajous`。均由 `.math` 计算点集/函数值，`.canvas` 只做坐标映射与绘制。

先创建画布，再直接运行：

```json
{ "action": "create", "width": 640, "height": 480, "background": "#f8fafc" }
```

```json
{ "action": "run", "canvas_id": "cv_xxx", "path": "skill/canvas-examples/ops/apple.canvas" }
```

`path` 相对 `workspace/`，可按需换成任意示例文件名，例如 `skill/canvas-examples/script/clock.canvas`、`skill/canvas-examples/garden.canvas`、`skill/canvas-examples/math-scene.canvas`。

---

# 一、ops 绘制示例（27 个）

## 1. 苹果

```json
[
  { "op": "ellipse", "x": 170, "y": 360, "w": 300, "h": 60, "fill": "rgba(15,23,42,0.16)" },
  { "op": "path", "d": "M 320 160 C 250 120 180 155 175 240 C 170 335 235 410 320 420 C 405 410 470 335 465 240 C 460 155 390 120 320 160 Z", "fill": "#e11d48", "stroke": "#9f1239", "lineWidth": 5 },
  { "op": "ellipse", "x": 215, "y": 195, "w": 70, "h": 105, "fill": "rgba(255,255,255,0.38)", "rotation": -0.35 },
  { "op": "circle", "x": 240, "y": 215, "r": 15, "fill": "rgba(255,255,255,0.75)" },
  { "op": "path", "d": "M 320 162 C 322 125 338 98 362 82", "stroke": "#7c4a1e", "lineWidth": 9 },
  { "op": "ellipse", "cx": 405, "cy": 92, "rx": 55, "ry": 25, "rotation": -0.45, "fill": "#22c55e", "stroke": "#15803d", "lineWidth": 3 },
  { "op": "path", "d": "M 365 92 C 395 78 435 78 458 88", "stroke": "#166534", "lineWidth": 2 },
  { "op": "text", "text": "Apple", "x": 320, "y": 458, "size": 26, "color": "#334155", "align": "center" }
]
```

## 2. 香蕉

```json
[
  { "op": "background", "color": "#f8fafc" },
  { "op": "path", "d": "M 170 330 C 150 230 210 150 330 130 C 430 115 500 170 505 220 C 470 255 400 250 340 265 C 280 280 230 310 200 350 Z", "fill": "#facc15", "stroke": "#ca8a04", "lineWidth": 4 },
  { "op": "path", "d": "M 205 320 C 250 285 310 255 390 235 C 440 222 475 218 500 218", "stroke": "#eab308", "lineWidth": 3 },
  { "op": "circle", "x": 175, "y": 333, "r": 8, "fill": "#78350f" },
  { "op": "circle", "x": 500, "y": 216, "r": 8, "fill": "#78350f" },
  { "op": "text", "text": "Banana", "x": 320, "y": 440, "size": 26, "color": "#334155", "align": "center" }
]
```

## 3. 梨子

```json
[
  { "op": "background", "color": "#f8fafc" },
  { "op": "ellipse", "x": 180, "y": 360, "w": 280, "h": 60, "fill": "rgba(15,23,42,0.15)" },
  { "op": "path", "d": "M 320 150 C 285 150 270 185 285 215 C 235 245 210 305 230 360 C 248 412 292 438 320 438 C 348 438 392 412 410 360 C 430 305 405 245 355 215 C 370 185 355 150 320 150 Z", "fill": "#a3e635", "stroke": "#4d7c0f", "lineWidth": 5 },
  { "op": "ellipse", "x": 255, "y": 245, "w": 55, "h": 90, "fill": "rgba(255,255,255,0.35)", "rotation": -0.3 },
  { "op": "path", "d": "M 320 152 C 322 120 338 98 360 84", "stroke": "#7c4a1e", "lineWidth": 8 },
  { "op": "ellipse", "cx": 395, "cy": 90, "rx": 48, "ry": 22, "rotation": -0.5, "fill": "#22c55e", "stroke": "#15803d", "lineWidth": 3 },
  { "op": "text", "text": "Pear", "x": 320, "y": 470, "size": 24, "color": "#334155", "align": "center" }
]
```

## 4. 正方形

```json
[
  { "op": "rect", "x": 220, "y": 140, "w": 200, "h": 200, "radius": 8, "fill": "#60a5fa", "stroke": "#1d4ed8", "lineWidth": 4 },
  { "op": "text", "text": "Square", "x": 320, "y": 390, "size": 26, "color": "#1e3a8a", "align": "center" }
]
```

## 5. 圆形

```json
[
  { "op": "circle", "x": 320, "y": 240, "r": 120, "fill": "#f472b6", "stroke": "#be185d", "lineWidth": 5 },
  { "op": "circle", "x": 280, "y": 200, "r": 30, "fill": "rgba(255,255,255,0.35)" },
  { "op": "text", "text": "Circle", "x": 320, "y": 400, "size": 26, "color": "#831843", "align": "center" }
]
```

## 6. 圆柱

```json
[
  { "op": "ellipse", "cx": 320, "cy": 350, "rx": 110, "ry": 35, "fill": "#2563eb" },
  { "op": "rect", "x": 210, "y": 140, "w": 220, "h": 210, "fill": "#60a5fa", "stroke": "#1d4ed8", "lineWidth": 3 },
  { "op": "ellipse", "cx": 320, "cy": 140, "rx": 110, "ry": 35, "fill": "#93c5fd", "stroke": "#1d4ed8", "lineWidth": 3 },
  { "op": "line", "x": 210, "y": 140, "x2": 210, "y2": 350, "stroke": "#1d4ed8", "lineWidth": 3 },
  { "op": "line", "x": 430, "y": 140, "x2": 430, "y2": 350, "stroke": "#1d4ed8", "lineWidth": 3 },
  { "op": "text", "text": "Cylinder", "x": 320, "y": 440, "size": 24, "color": "#1e3a8a", "align": "center" }
]
```

## 7. 三角形

```json
[
  { "op": "polygon", "points": [[320, 110], [170, 360], [470, 360]], "fill": "#f97316", "stroke": "#c2410c", "lineWidth": 4 },
  { "op": "text", "text": "Triangle", "x": 320, "y": 405, "size": 24, "color": "#7c2d12", "align": "center" }
]
```

## 8. 五角星

```json
[
  { "op": "star", "x": 320, "y": 240, "outerR": 125, "innerR": 52, "points": 5, "fill": "#facc15", "stroke": "#ca8a04", "lineWidth": 4 },
  { "op": "text", "text": "Star", "x": 320, "y": 420, "size": 24, "color": "#713f12", "align": "center" }
]
```

## 9. 心形

```json
[
  { "op": "path", "d": "M 320 400 C 220 330 160 270 160 205 C 160 150 200 120 245 120 C 280 120 305 140 320 168 C 335 140 360 120 395 120 C 440 120 480 150 480 205 C 480 270 420 330 320 400 Z", "fill": "#ef4444", "stroke": "#b91c1c", "lineWidth": 4 },
  { "op": "ellipse", "x": 235, "y": 175, "w": 45, "h": 70, "fill": "rgba(255,255,255,0.35)", "rotation": -0.4 },
  { "op": "text", "text": "Heart", "x": 320, "y": 440, "size": 24, "color": "#7f1d1d", "align": "center" }
]
```

## 10. 云朵

```json
[
  { "op": "background", "color": "#bae6fd" },
  { "op": "ellipse", "x": 180, "y": 235, "w": 170, "h": 110, "fill": "#ffffff" },
  { "op": "ellipse", "x": 275, "y": 195, "w": 190, "h": 135, "fill": "#ffffff" },
  { "op": "circle", "x": 430, "y": 275, "r": 55, "fill": "#ffffff" },
  { "op": "rect", "x": 210, "y": 270, "w": 250, "h": 55, "radius": 26, "fill": "#ffffff" },
  { "op": "text", "text": "Cloud", "x": 320, "y": 400, "size": 24, "color": "#075985", "align": "center" }
]
```

## 11. 太阳

```json
[
  { "op": "background", "color": "#f0f9ff" },
  { "op": "star", "x": 320, "y": 240, "outerR": 175, "innerR": 120, "points": 12, "fill": "#fde68a" },
  { "op": "circle", "x": 320, "y": 240, "r": 100, "fill": "#fbbf24", "stroke": "#f59e0b", "lineWidth": 4 },
  { "op": "text", "text": "Sun", "x": 320, "y": 445, "size": 24, "color": "#92400e", "align": "center" }
]
```

## 12. 月亮

```json
[
  { "op": "background", "color": "#0f172a" },
  { "op": "path", "d": "M 380 110 C 295 125 235 195 235 280 C 235 365 295 435 380 450 C 325 400 295 340 295 280 C 295 220 325 160 380 110 Z", "fill": "#fde68a", "stroke": "#ca8a04", "lineWidth": 3 },
  { "op": "circle", "x": 470, "y": 120, "r": 5, "fill": "#f8fafc" },
  { "op": "circle", "x": 520, "y": 210, "r": 3, "fill": "#f8fafc" },
  { "op": "circle", "x": 455, "y": 330, "r": 4, "fill": "#f8fafc" },
  { "op": "text", "text": "Moon", "x": 360, "y": 470, "size": 22, "color": "#fde68a", "align": "center" }
]
```

## 13. 房子

```json
[
  { "op": "background", "color": "#e0f2fe" },
  { "op": "rect", "x": 200, "y": 220, "w": 240, "h": 180, "fill": "#fef3c7", "stroke": "#92400e", "lineWidth": 4 },
  { "op": "polygon", "points": [[320, 105], [175, 230], [465, 230]], "fill": "#b91c1c", "stroke": "#7f1d1d", "lineWidth": 4 },
  { "op": "rect", "x": 295, "y": 305, "w": 55, "h": 95, "fill": "#78350f" },
  { "op": "rect", "x": 235, "y": 255, "w": 65, "h": 55, "fill": "#93c5fd", "stroke": "#1d4ed8", "lineWidth": 3 },
  { "op": "rect", "x": 345, "y": 255, "w": 65, "h": 55, "fill": "#93c5fd", "stroke": "#1d4ed8", "lineWidth": 3 },
  { "op": "text", "text": "House", "x": 320, "y": 445, "size": 24, "color": "#7c2d12", "align": "center" }
]
```

## 14. 树

```json
[
  { "op": "background", "color": "#ecfdf5" },
  { "op": "rect", "x": 300, "y": 315, "w": 40, "h": 110, "fill": "#7c4a1e" },
  { "op": "circle", "x": 320, "y": 235, "r": 90, "fill": "#16a34a" },
  { "op": "circle", "x": 255, "y": 275, "r": 65, "fill": "#22c55e" },
  { "op": "circle", "x": 385, "y": 275, "r": 65, "fill": "#22c55e" },
  { "op": "circle", "x": 320, "y": 185, "r": 58, "fill": "#4ade80" },
  { "op": "text", "text": "Tree", "x": 320, "y": 465, "size": 24, "color": "#14532d", "align": "center" }
]
```

## 15. 笑脸

```json
[
  { "op": "background", "color": "#fefce8" },
  { "op": "circle", "x": 320, "y": 235, "r": 130, "fill": "#fde047", "stroke": "#ca8a04", "lineWidth": 5 },
  { "op": "circle", "x": 275, "y": 205, "r": 14, "fill": "#111827" },
  { "op": "circle", "x": 365, "y": 205, "r": 14, "fill": "#111827" },
  { "op": "arc", "x": 320, "y": 245, "r": 70, "start": 0.63, "end": 2.51, "stroke": "#111827", "lineWidth": 7 },
  { "op": "text", "text": "Smile", "x": 320, "y": 420, "size": 24, "color": "#713f12", "align": "center" }
]
```

## 16. 箭头

```json
[
  { "op": "polygon", "points": [[140, 210], [380, 210], [380, 155], [510, 240], [380, 325], [380, 270], [140, 270]], "fill": "#0ea5e9", "stroke": "#0369a1", "lineWidth": 4 },
  { "op": "text", "text": "Arrow", "x": 320, "y": 400, "size": 24, "color": "#0c4a6e", "align": "center" }
]
```

## 17. 流程图节点

```json
[
  { "op": "background", "color": "#f8fafc" },
  { "op": "rect", "x": 100, "y": 185, "w": 190, "h": 100, "radius": 16, "fill": "#dbeafe", "stroke": "#2563eb", "lineWidth": 4 },
  { "op": "text", "text": "开始", "x": 195, "y": 245, "size": 28, "color": "#1e3a8a", "align": "center" },
  { "op": "line", "x": 290, "y": 235, "x2": 405, "y2": 235, "stroke": "#2563eb", "lineWidth": 4 },
  { "op": "polygon", "points": [[405, 215], [450, 235], [405, 255]], "fill": "#2563eb" },
  { "op": "rect", "x": 450, "y": 185, "w": 150, "h": 100, "radius": 16, "fill": "#dcfce7", "stroke": "#16a34a", "lineWidth": 4 },
  { "op": "text", "text": "结束", "x": 525, "y": 245, "size": 28, "color": "#14532d", "align": "center" }
]
```

## 18. 柱状图

```json
[
  { "op": "line", "x": 70, "y": 390, "x2": 570, "y2": 390, "stroke": "#94a3b8", "lineWidth": 3 },
  { "op": "rect", "x": 110, "y": 290, "w": 60, "h": 100, "radius": 8, "fill": "#3b82f6" },
  { "op": "rect", "x": 200, "y": 220, "w": 60, "h": 170, "radius": 8, "fill": "#22c55e" },
  { "op": "rect", "x": 290, "y": 255, "w": 60, "h": 135, "radius": 8, "fill": "#f59e0b" },
  { "op": "rect", "x": 380, "y": 160, "w": 60, "h": 230, "radius": 8, "fill": "#ef4444" },
  { "op": "rect", "x": 470, "y": 240, "w": 60, "h": 150, "radius": 8, "fill": "#a855f7" },
  { "op": "text", "text": "A", "x": 140, "y": 420, "size": 20, "color": "#334155", "align": "center" },
  { "op": "text", "text": "B", "x": 230, "y": 420, "size": 20, "color": "#334155", "align": "center" },
  { "op": "text", "text": "C", "x": 320, "y": 420, "size": 20, "color": "#334155", "align": "center" },
  { "op": "text", "text": "D", "x": 410, "y": 420, "size": 20, "color": "#334155", "align": "center" },
  { "op": "text", "text": "E", "x": 500, "y": 420, "size": 20, "color": "#334155", "align": "center" }
]
```

## 19. 折线图

```json
[
  { "op": "line", "x": 80, "y": 380, "x2": 560, "y2": 380, "stroke": "#cbd5e1", "lineWidth": 2 },
  { "op": "polyline", "points": [[110, 320], [200, 250], [290, 285], [380, 175], [470, 220], [540, 130]], "stroke": "#2563eb", "lineWidth": 5 },
  { "op": "circle", "x": 110, "y": 320, "r": 7, "fill": "#2563eb" },
  { "op": "circle", "x": 200, "y": 250, "r": 7, "fill": "#2563eb" },
  { "op": "circle", "x": 290, "y": 285, "r": 7, "fill": "#2563eb" },
  { "op": "circle", "x": 380, "y": 175, "r": 7, "fill": "#2563eb" },
  { "op": "circle", "x": 470, "y": 220, "r": 7, "fill": "#2563eb" },
  { "op": "circle", "x": 540, "y": 130, "r": 7, "fill": "#2563eb" }
]
```

## 20. 饼图

```json
[
  { "op": "circle", "x": 320, "y": 230, "r": 140, "fill": "#e2e8f0" },
  { "op": "arc", "x": 320, "y": 230, "r": 140, "start": -1.5708, "end": 0, "pie": true, "fill": "#ef4444" },
  { "op": "arc", "x": 320, "y": 230, "r": 140, "start": 0, "end": 1.5708, "pie": true, "fill": "#3b82f6" },
  { "op": "arc", "x": 320, "y": 230, "r": 140, "start": 1.5708, "end": 3.1416, "pie": true, "fill": "#22c55e" },
  { "op": "arc", "x": 320, "y": 230, "r": 140, "start": 3.1416, "end": 4.7124, "pie": true, "fill": "#f59e0b" },
  { "op": "circle", "x": 320, "y": 230, "r": 55, "fill": "#ffffff" },
  { "op": "text", "text": "Pie", "x": 320, "y": 245, "size": 26, "color": "#334155", "align": "center" }
]
```

## 21. 靶子

```json
[
  { "op": "circle", "x": 320, "y": 235, "r": 135, "fill": "#fee2e2" },
  { "op": "circle", "x": 320, "y": 235, "r": 100, "fill": "#ffffff", "stroke": "#ef4444", "lineWidth": 4 },
  { "op": "circle", "x": 320, "y": 235, "r": 68, "fill": "#ef4444" },
  { "op": "circle", "x": 320, "y": 235, "r": 38, "fill": "#ffffff" },
  { "op": "circle", "x": 320, "y": 235, "r": 14, "fill": "#ef4444" },
  { "op": "text", "text": "Target", "x": 320, "y": 425, "size": 24, "color": "#7f1d1d", "align": "center" }
]
```

## 22. 齿轮

```json
[
  { "op": "star", "x": 320, "y": 235, "outerR": 120, "innerR": 95, "points": 10, "fill": "#64748b", "stroke": "#334155", "lineWidth": 3 },
  { "op": "circle", "x": 320, "y": 235, "r": 52, "fill": "#f8fafc", "stroke": "#334155", "lineWidth": 3 },
  { "op": "circle", "x": 320, "y": 235, "r": 14, "fill": "#64748b" },
  { "op": "text", "text": "Gear", "x": 320, "y": 435, "size": 24, "color": "#1e293b", "align": "center" }
]
```

## 23. 电池

```json
[
  { "op": "rect", "x": 200, "y": 185, "w": 190, "h": 110, "radius": 14, "fill": "#e2e8f0", "stroke": "#334155", "lineWidth": 5 },
  { "op": "rect", "x": 390, "y": 215, "w": 22, "h": 50, "radius": 6, "fill": "#334155" },
  { "op": "rect", "x": 218, "y": 203, "w": 120, "h": 74, "radius": 8, "fill": "#22c55e" },
  { "op": "text", "text": "82%", "x": 350, "y": 245, "size": 26, "color": "#0f172a", "align": "center" }
]
```

## 24. 书本

```json
[
  { "op": "rect", "x": 170, "y": 115, "w": 300, "h": 250, "radius": 10, "fill": "#1d4ed8", "stroke": "#1e3a8a", "lineWidth": 4 },
  { "op": "rect", "x": 205, "y": 138, "w": 240, "h": 204, "fill": "#f8fafc" },
  { "op": "line", "x": 205, "y": 138, "x2": 205, "y2": 342, "stroke": "#94a3b8", "lineWidth": 3 },
  { "op": "text", "text": "Canvas", "x": 330, "y": 225, "size": 32, "color": "#1e293b", "align": "center" },
  { "op": "text", "text": "Examples", "x": 330, "y": 270, "size": 22, "color": "#64748b", "align": "center" },
  { "op": "rect", "x": 245, "y": 300, "w": 150, "h": 8, "radius": 4, "fill": "#cbd5e1" }
]
```

## 25. 火箭

```json
[
  { "op": "background", "color": "#0f172a" },
  { "op": "star", "x": 320, "y": 328, "outerR": 46, "innerR": 18, "points": 8, "fill": "#f59e0b" },
  { "op": "polygon", "points": [[320, 55], [382, 215], [258, 215]], "fill": "#e2e8f0", "stroke": "#475569", "lineWidth": 4 },
  { "op": "polygon", "points": [[258, 210], [212, 292], [258, 278]], "fill": "#ef4444", "stroke": "#b91c1c", "lineWidth": 3 },
  { "op": "polygon", "points": [[382, 210], [428, 292], [382, 278]], "fill": "#ef4444", "stroke": "#b91c1c", "lineWidth": 3 },
  { "op": "rect", "x": 298, "y": 212, "w": 44, "h": 26, "fill": "#475569" },
  { "op": "circle", "x": 320, "y": 145, "r": 27, "fill": "#38bdf8", "stroke": "#0c4a6e", "lineWidth": 4 },
  { "op": "text", "text": "Rocket", "x": 320, "y": 430, "size": 24, "color": "#e2e8f0", "align": "center" }
]
```

## 26. 温度计

```json
[
  { "op": "rect", "x": 300, "y": 95, "w": 40, "h": 240, "radius": 20, "fill": "#f8fafc", "stroke": "#334155", "lineWidth": 4 },
  { "op": "rect", "x": 308, "y": 205, "w": 24, "h": 120, "radius": 12, "fill": "#ef4444" },
  { "op": "circle", "x": 320, "y": 352, "r": 40, "fill": "#ef4444", "stroke": "#334155", "lineWidth": 4 },
  { "op": "circle", "x": 320, "y": 352, "r": 20, "fill": "#dc2626" },
  { "op": "text", "text": "32°C", "x": 385, "y": 235, "size": 26, "color": "#334155" }
]
```

## 27. 便签

```json
[
  { "op": "rect", "x": 170, "y": 100, "w": 300, "h": 250, "fill": "#fef08a", "stroke": "#ca8a04", "lineWidth": 3 },
  { "op": "polygon", "points": [[410, 100], [470, 160], [410, 160]], "fill": "#fde047" },
  { "op": "text", "text": "TODO", "x": 200, "y": 155, "size": 34, "color": "#713f12" },
  { "op": "line", "x": 200, "y": 195, "x2": 420, "y2": 195, "stroke": "#a16207", "lineWidth": 3 },
  { "op": "line", "x": 200, "y": 235, "x2": 400, "y2": 235, "stroke": "#a16207", "lineWidth": 3 },
  { "op": "line", "x": 200, "y": 275, "x2": 380, "y2": 275, "stroke": "#a16207", "lineWidth": 3 },
  { "op": "circle", "x": 200, "y": 320, "r": 9, "fill": "#ca8a04" },
  { "op": "text", "text": "写画布示例", "x": 220, "y": 327, "size": 22, "color": "#713f12" }
]
```

---

# 二、画板函数调用示例（12 个）

以下代码用于 `{ "action": "script", "canvas_id": "cv_xxx", "code": "..." }`。可直接调用图形函数，无需 `ore.` 前缀。

## 1. 棋盘格

```js
clear();
background('#ffffff');
const size = 50;
for (let row = 0; row < 8; row++) {
  for (let col = 0; col < 8; col++) {
    if ((row + col) % 2 === 0) {
      rect(60 + col * size, 40 + row * size, size, size, { fill: '#1e293b' });
    }
  }
}
```

## 2. 同心圆

```js
clear();
background('#f8fafc');
const colors = ['#ef4444', '#f97316', '#facc15', '#22c55e', '#3b82f6', '#a855f7'];
for (let i = 0; i < 6; i++) {
  circle(width / 2, height / 2, 150 - i * 24, { fill: colors[i] });
}
```

## 3. 正弦波与坐标轴

```js
clear();
background('#ffffff');
line(40, height / 2, width - 40, height / 2, { stroke: '#94a3b8', lineWidth: 2 });
line(width / 2, 40, width / 2, height - 40, { stroke: '#94a3b8', lineWidth: 2 });
plot('sin(x)', { xmin: -Math.PI * 2, xmax: Math.PI * 2, color: '#2563eb', lineWidth: 4 });
```

## 4. 多曲线对比

```js
clear();
background('#ffffff');
draw({
  op: 'plot',
  xmin: -Math.PI * 2,
  xmax: Math.PI * 2,
  samples: 300,
  lineWidth: 3,
  curves: [
    { expression: 'sin(x)', color: '#ef4444' },
    { expression: 'cos(x)', color: '#2563eb' },
    { expression: 'diff(sin(x),x)', color: '#16a34a' }
  ]
});
```

## 5. 隐式曲线

```js
clear();
background('#ffffff');
implicit('x^2+y^2=4', { xmin: -3, xmax: 3, ymin: -3, ymax: 3, color: '#a855f7', lineWidth: 3 });
implicit('y^2-x=0', { xmin: 0, xmax: 4, ymin: -3, ymax: 3, colors: ['#f59e0b', '#22c55e'], lineWidth: 2 });
```

## 6. 螺旋线

```js
clear();
background('#0f172a');
for (let i = 0; i < 220; i++) {
  const angle = i * 0.35;
  const radius = 4 + i * 1.1;
  const x = width / 2 + Math.cos(angle) * radius;
  const y = height / 2 + Math.sin(angle) * radius;
  circle(x, y, 2 + i * 0.025, { fill: '#38bdf8' });
}
```

## 7. 渐变条纹

```js
clear();
background('#ffffff');
for (let i = 0; i < 24; i++) {
  const alpha = (i + 1) / 24;
  rect(40 + i * 23, 120, 20, 240, { fill: `rgba(37,99,235,${alpha})` });
}
text('Gradient', 320, 405, { size: 28, align: 'center', color: '#1e3a8a' });
```

## 8. 星星网格

```js
clear();
background('#0f172a');
for (let row = 0; row < 3; row++) {
  for (let col = 0; col < 5; col++) {
    star(100 + col * 110, 100 + row * 130, 34, {
      points: 5,
      innerR: 15,
      fill: ['#facc15', '#38bdf8', '#f472b6'][row],
      stroke: '#e2e8f0',
      lineWidth: 1
    });
  }
}
```

## 9. 气泡

```js
clear();
background('#eff6ff');
let seed = 42;
const random = () => {
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed / 4294967296;
};
for (let i = 0; i < 70; i++) {
  const r = 4 + random() * 18;
  circle(40 + random() * (width - 80), 40 + random() * (height - 80), r, {
    fill: `rgba(59,130,246,${0.25 + random() * 0.55})`
  });
}
```

## 10. 时钟

```js
clear();
background('#f8fafc');
circle(320, 235, 145, { fill: '#ffffff', stroke: '#334155', lineWidth: 6 });
for (let i = 0; i < 12; i++) {
  const angle = (i * Math.PI) / 6 - Math.PI / 2;
  line(
    320 + Math.cos(angle) * 118,
    235 + Math.sin(angle) * 118,
    320 + Math.cos(angle) * 132,
    235 + Math.sin(angle) * 132,
    { stroke: '#64748b', lineWidth: 5 }
  );
}
line(320, 235, 320, 150, { stroke: '#ef4444', lineWidth: 6 });
line(320, 235, 390, 270, { stroke: '#2563eb', lineWidth: 5 });
circle(320, 235, 9, { fill: '#111827' });
text('12:20', 320, 425, { size: 26, align: 'center', color: '#334155' });
```

## 11. 柱状图循环

```js
clear();
background('#ffffff');
const data = [35, 60, 48, 80, 55];
const barWidth = 60;
const gap = 25;
const startX = 90;
line(60, 380, 580, 380, { stroke: '#94a3b8', lineWidth: 2 });
data.forEach((value, i) => {
  const barHeight = value * 3;
  const x = startX + i * (barWidth + gap);
  rect(x, 380 - barHeight, barWidth, barHeight, { fill: '#3b82f6', radius: 8 });
  text(String(value), x + barWidth / 2, 360 - barHeight, {
    size: 18,
    align: 'center',
    color: '#1e3a8a'
  });
});
```

## 12. 圆环进度

```js
clear();
background('#ffffff');
arc(320, 235, 110, -Math.PI / 2, Math.PI * 1.5, { stroke: '#e2e8f0', lineWidth: 20 });
arc(320, 235, 110, -Math.PI / 2, -Math.PI / 2 + Math.PI * 1.45, {
  stroke: '#22c55e',
  lineWidth: 20
});
text('72%', 320, 250, { size: 46, align: 'center', color: '#14532d' });
text('Progress', 320, 300, { size: 20, align: 'center', color: '#64748b' });
```

## 13. 曼陀罗

```js
clear();
background('#0f172a');
for (let i = 0; i < 12; i++) {
  const angle = (i * Math.PI) / 6;
  const x = width / 2 + Math.cos(angle) * 150;
  const y = height / 2 + Math.sin(angle) * 150;
  star(x, y, 28, {
    points: 6,
    innerR: 12,
    fill: `hsl(${i * 30}, 75%, 60%)`
  });
}
circle(width / 2, height / 2, 42, { fill: '#f8fafc' });
```

## 14. 参数曲线（李萨如）

```js
clear();
background('#ffffff');
const points = [];
for (let i = 0; i <= 400; i++) {
  const t = (i / 400) * Math.PI * 2;
  points.push([
    320 + Math.sin(3 * t) * 220,
    235 + Math.sin(2 * t) * 150
  ]);
}
polyline(points, { stroke: '#7c3aed', lineWidth: 3 });
text('Lissajous', 320, 425, { size: 24, align: 'center', color: '#4c1d95' });
```

## 15. 贝塞尔曲线与多点平滑曲线

```json
{
  "action": "draw",
  "canvas_id": "cv_xxx",
  "ops": [
    { "op": "bezier", "points": [[60, 300], [140, 120], [300, 380], [420, 180]], "stroke": "#2563eb", "lineWidth": 4 },
    { "op": "spline", "points": [[60, 380], [130, 320], [200, 380], [270, 320], [340, 380]], "stroke": "#16a34a", "lineWidth": 4 },
    { "op": "circle", "x": 60, "y": 300, "r": 5, "fill": "#2563eb" },
    { "op": "circle", "x": 420, "y": 180, "r": 5, "fill": "#2563eb" }
  ]
}
```

## 16. 定义苹果图形并复用

```json
{ "action": "def", "canvas_id": "cv_xxx", "name": "apple", "params": "x, y, s = 1",
  "body": "circle(x, y, 42*s, { fill: '#e11d48', stroke: '#9f1239', lineWidth: 4 }); line(x, y-36*s, x+8*s, y-62*s, { stroke: '#7c4a1e', lineWidth: 6 });" }
```

```json
{
  "action": "draw",
  "canvas_id": "cv_xxx",
  "ops": [
    { "op": "call", "name": "apple", "args": [160, 220, 1] },
    { "op": "call", "name": "apple", "args": [340, 220, 0.65] }
  ]
}
```

## 17. .canvas 文件与 import

`workspace/canvas/garden/flower.canvas`：

```js
def flower(x, y, color) {
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    circle(x + Math.cos(a) * 26, y + Math.sin(a) * 26, 16, { fill: color, alpha: 0.8 });
  }
  circle(x, y, 18, { fill: '#facc15' });
}
```

`workspace/canvas/garden.canvas`：

```js
import "garden/flower.canvas";
for (let i = 0; i < 4; i++) {
  flower(120 + i * 140, 220, i % 2 ? '#f59e0b' : '#ec4899');
}
```

```json
{ "action": "run", "canvas_id": "cv_xxx", "path": "canvas/garden.canvas" }
```

## 18. .canvas 调用 .math 计算点

`workspace/math/lib/curves.math`：

```text
export def f(x) {
  return x^2 + 1
}

export def curvePoints(n) {
  return sample("sin(x)", -3, 3, n)
}
```

`workspace/canvas/math-scene.canvas`：

```js
import "../../math/lib/curves.math";

const pts = curvePoints(60).map(([x, y]) => [320 + x * 70, 200 - y * 70]);
spline(pts, { stroke: '#2563eb', lineWidth: 3 });
text('f(2) = ' + f(2), 20, 30, { size: 18 });
```

```json
{ "action": "run", "canvas_id": "cv_xxx", "path": "canvas/math-scene.canvas" }
```

---

# 三、推荐搭配

- 点集计算、函数求值放到 `.math`，用 `export def` + `sample` / `linspace` / `point`；绘制放到 `.canvas`。
- 简单折线用 `polyline`；需要平滑经过所有点时用 `spline` / `curve`；两段控制点曲线用 `bezier`。
- 重复出现的图形用 `action=def` 定义一次，之后用 `{op:"call"}` 或脚本直接调用。
- 多文件、带控制流的复杂画布写成 `.canvas`，用 `import` 拆分公共图形。
- 复杂图形优先用 `path`，比多个基本形状更好控制轮廓。
- 需要重复图案、循环、随机效果时用 `script` + 图形函数。
- 数学函数曲线用 `plot`；二维隐式方程用 `implicit`。
- 多条曲线用 `curves` + `colors`，避免颜色重复。
- 每个画布建议不超过 3000 个操作，超出后新建画布。
