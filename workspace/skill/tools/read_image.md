# read_image

读取本地图片并显示在对话中。路径可以是 `workspace/` 相对路径，也可以是本机绝对路径；支持 PNG、JPEG、WebP、GIF、BMP 与 SVG。

## 参数

| 参数 | 说明 |
| --- | --- |
| `path` | 图片路径：workspace 相对路径（如 `images/a.png`）或绝对路径（如 `/Users/me/a.png`） |
| `title` | 显示标题，默认使用文件名 |
| `max_width` | 可选：宽度超过该值时等比缩小，输出 PNG |
| `show` | 是否显示在对话中，默认 `true` |

## 示例

读取 workspace 内图片：

```json
{ "path": "images/chart.png" }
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
- `workspace/` 外的图片会复制到 `workspace/images/<name>-<hash>.<ext>` 后再展示；缩放后的图片会写成 PNG。
- 单张图片最大 40MB。
- 如果只是想在回答里引用图片，也可以用 `show_artifact`；`read_image` 更适合直接读取任意本地路径。
