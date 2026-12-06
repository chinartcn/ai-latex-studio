# MCP 工具

把远程 MCP（Model Context Protocol）Server 的工具接入模型。

## 配置

在设置面板「MCP · 工具服务器」中：

| 字段 | 说明 |
| --- | --- |
| 名称 | 显示名，也会参与工具名前缀 |
| 端点 | MCP **Streamable HTTP** 地址，如 `https://example.com/mcp` |
| Token | 可选；发送为 `Authorization: Bearer <token>` |
| 启用 | 关闭后不加载该服务器的工具 |

也可用环境变量 `MCP_SERVERS`（JSON 数组）：

```json
[
  { "id": "search", "name": "Search", "url": "https://example.com/mcp", "token": "", "enabled": true }
]
```

保存后可在设置中点「测试连接」查看工具数量与名称。

## 工具命名

服务器工具会以 `mcp_<服务器名>_<工具名>` 暴露给模型，例如：

- 服务器 `Search` 的 `web_search` → `mcp_search_web_search`
- 服务器 `Files` 的 `read_file` → `mcp_files_read_file`

名称会做安全字符过滤，超长会截断，冲突时追加 `_2`、`_3`。

## 调用

模型直接像普通工具一样调用，参数为该 MCP 工具 `inputSchema` 定义的 JSON：

```json
{ "query": "量子计算 最新进展", "max_results": 5 }
```

后端会新建 MCP 会话执行 `initialize` → `notifications/initialized` → `tools/call`，把返回的文本或 `structuredContent` 作为工具结果。只支持基于 HTTP 的 MCP Server，不支持 stdio / 本地进程方式。

## 注意

- 工具列表在每次对话开始时拉取，单次对话内保持固定；修改服务器配置后新开对话生效。
- 每个服务器最多加载 40 个工具，总计最多 60 个。
- 服务器不可达时会跳过，不影响其它工具和正常对话。
- 子 agent 当前只使用内置工具，不加载 MCP 工具。
