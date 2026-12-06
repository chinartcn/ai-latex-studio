# read_image

读取图片并显示在对话中。路径可以是 `workspace/` 相对路径、本机绝对路径、`http(s)` 图片 URL 或 `data:image` base64；支持 PNG、JPEG、WebP、GIF、BMP 与 SVG。

## 参数

| 参数 | 说明 |
| --- | --- |
| `path` | 图片路径：workspace 相对路径（如 `images/a.png`）、绝对路径（如 `/Users/me/a.png`）、`https://...` 或 `data:image/png;base64,...` |
| `title` | 显示标题，默认使用文件名 |
| `max_width` | 可选：宽度超过该值时等比缩小，输出 PNG |
| `show` | 是否显示在对话中，默认 `true` |

## 示例

读取 workspace 内图片：

```json
{ "path": "images/chart.png" }
```

读取外部 URL：

```json
{ "path": "https://example.com/photo.jpg", "max_width": 1200, "title": "参考图" }
```

读取本机绝对路径并缩放：

```json
{ "path": "/Users/me/Pictures/photo.jpg", "max_width": 1200, "title": "参考图" }
```

只读取信息、不展示：

```json
{ "path": "images/scan.png", "show": false }
```

## 返回与行为

- 返回图片尺寸、格式与文件大小；SVG 显示为 `SVG`。
- 显示时会创建图片卡片，可直接在对话中查看。
- `workspace/` 外的图片（含 URL）会复制到 `workspace/images/<name>-<hash>.<ext>` 后再展示；缩放后的图片会写成 PNG。
- 远程图片最多等待 15 秒，单张最大 40MB。
- 如果只是想在回答里引用图片，也可以用 `show_artifact`；`read_image` 更适合直接读取任意本地路径或外部 URL。
