# reuse_artifact

按 id 再次调用已有产物。

## 参数

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `id` | string | 是 | 要再次调用的产物 id |
| `background` | boolean | 否 | 仅 `job_`：是否再次后台运行，默认 false |
| `timeout_ms` | number | 否 | 仅 `job_`：超时毫秒 |

## 按类型的动作

| id 前缀 | 行为 |
| --- | --- |
| `job_` | 重新运行该任务（前台或后台） |
| `math_` | 重新编译并显示该 LaTeX |
| `svg_` | 返回 SVG 源码，便于修改后重新输出 |
| `ui` | 重新展示该界面 |
| `ask_` | 返回原问题与回答 |

## 示例

```json
{"id": "job_ab12cd34", "background": true, "timeout_ms": 300000}
```

返回：`已重新在后台启动（原 job_ab12cd34 → 新 job_id=job_xxx）。用 inspect_artifact 查看进度。`

```json
{"id": "math_e5f6g7h8"}
```

返回：`已本地编译并显示在对话中（math_id=...）。`

## 注意

- `job_` 重跑会生成新的 `job_id`，原任务记录保留。
- `svg_` 只返回源码，不会自动显示；修改后需重新输出 SVG 或写入文件。
- `ui` 再次展示时保留原 `widget_id`；要修改内容请用 `render_ui` 传 `widget_id`。
- `ask_` 已超时/未回答时无法复活，需要再次询问请调用 `ask_user`。
- 先 `inspect_artifact` 确认内容再复用，避免重复渲染。
