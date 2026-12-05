# agent_send

给主 agent 或其它子 agent 发送运行时消息。

## 参数

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `to` | string | 是 | `main`、agent_id 或子 agent 名称 |
| `message` | string | 是 | 消息内容 |

## 示例

给主 agent：

```json
{"to": "main", "message": "已完成调研，结论在 notes/tikz.md；需要我继续画示例吗？"}
```

给另一个子 agent：

```json
{"to": "agent_ab12cd34", "message": "请把第 3 节的公式补成 TikZ 图。"}
```

## 注意

- 子 agent 可以用 `agent_list` 获取其它 agent 的 id 或名称。
- 消息会进入对方收件箱；对方在下一轮模型调用前会自动读取，也可以主动调用 `agent_inbox`。
- 不要用 `agent_send` 发送超长内容；大文件请写进 `workspace/` 并发送路径。
