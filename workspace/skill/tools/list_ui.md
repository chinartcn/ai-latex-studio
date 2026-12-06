# list_ui

列出当前对话中所有通过 `render_ui` 创建的交互组件。

## 参数

| 参数 | 类型 | 必填 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| `limit` | number | 否 | 20 | 最多列出多少个，范围 1–50 |

## 示例

```json
{"limit": 10}
```

## 返回

每个组件一行：

```
- widget_id=3f2a9c1b4d5e6f70 标题「满意度调查」模板=survey 模式=blocking 状态=answered 版本=2 更新=2026-...；最近回调：submit(已交付)
```

末尾提示：需要修改或再次展示时，用 `render_ui` 并传对应的 `widget_id`。

无组件时返回：`本会话还没有通过 render_ui 创建的组件。`

## 注意

- 状态可能是 `active`、`answered`、`expired`。
- “最近回调”最多显示 3 条，括号表示是否已交付给 AI。
- 修改界面：`render_ui` 传 `widget_id`；原样再次展示：`reuse_artifact` 传该 id。
