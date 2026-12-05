# agent_list

列出本会话所有子 agent 的 id、名称、状态、轮次和最近结果。

## 参数

无。

## 返回

```
- agent_ab12cd34「tikz-researcher」状态=running 轮次=3
  任务：调研 workspace/ 中的 LaTeX 文档…
  最近结果：…
```

状态：`running` / `done` / `error` / `stopped`。

用于拿到 agent_id，再配合 `agent_send` 或 `agent_inbox` 使用。
