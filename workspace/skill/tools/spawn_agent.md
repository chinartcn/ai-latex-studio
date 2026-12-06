# spawn_agent

非阻塞创建一个子 agent，在后台独立执行任务。工具立即返回，不暂停当前对话。

## 参数

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `task` | string | 是 | 完整任务描述，写清目标、约束、期望输出 |
| `name` | string | 否 | 名称，便于 `agent_send` / `agent_list` 识别 |
| `max_rounds` | number | 否 | 该子 agent 自己的工具轮次上限，默认 80，最大 400；达到上限会在结果里提示主 agent 是否继续 |

## 返回

```
已创建子 agent：researcher（agent_ab12cd34），它正在后台执行，不会阻塞本轮。
```

## 行为

- 子 agent 有独立的工具轮次计数，不占用主 agent 的轮次。
- 子 agent 可使用文件、Node、数学、LaTeX、绘图等工具，但不能继续创建子 agent。
- 子 agent 完成后会向 `main` 发送完成消息，主 agent 会在之后的工具轮次或下一次对话中收到。
- 同时最多运行 8 个子 agent。

## 示例

```json
{"task": "调研 workspace/ 中的 LaTeX 文档，总结可复用的 TikZ 写法和问题，写成 notes/tikz.md", "name": "tikz-researcher"}
```

随后可用 `agent_list` 查看进度，用 `agent_inbox` 读取消息。
