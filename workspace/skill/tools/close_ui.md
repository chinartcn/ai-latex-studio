# close_ui

关闭当前对话里的交互组件或页面悬浮窗。关闭后悬浮窗会立即从页面移除，刷新页面也不会再恢复。

## 参数

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `widget_id` | string | 是（或用 `ui_id` 代替） | 要关闭的组件 id（别名 `ui_id`） |

## 返回

- 成功：`已关闭组件 widget_id=...（标题「...」，悬浮窗已从页面移除）。`
- 找不到：`未找到组件：...`

## 用法

```json
{"widget_id": "3f2a9c1b7d4e5a60"}
```

先调用 `list_ui({})` 拿到 `widget_id`，再关闭对应组件。关闭只是把状态置为 `closed`，组件文件仍保留在 `data/widgets/`，历史消息里的内联界面不受影响。

## 提示

- 只需关闭悬浮窗时，也可以直接用 `render_ui` 传同一个 `widget_id` 并设置 `placement:"inline"` 把它收回消息流。
- 关闭后如需重新展示，用 `reuse_artifact({ id: widget_id })` 或重新 `render_ui`。
