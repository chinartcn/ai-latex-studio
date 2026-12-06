# web_search

联网搜索最新信息：新闻、版本发布、价格、文档、事实核查等模型知识可能过时的内容。

## 参数

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `query` | string | 是 | 搜索关键词，中英文均可，最多 400 字 |
| `max_results` | number | 否 | 返回条数，1–10，默认 5 |
| `site` | string | 否 | 只搜索指定站点，如 `github.com` |
| `filetype` | string | 否 | 文件类型，如 `pdf`、`docx` |
| `time_range` | string | 否 | `day` / `week` / `month` / `year` |
| `topic` | string | 否 | `general`（默认）/ `news` / `finance` |
| `include_answer` | boolean | 否 | 是否附带第三方 AI 摘要，默认 `false` |

## 返回

纯文本列表：

```
搜索「query」：3 条结果
1. 标题
   https://example.com/page
   时间：2026-03-11
   摘要：……
```

传 `include_answer:true` 时，开头会多一段「第三方 AI 摘要（仅供参考，请用下方链接核对）」。

## 用法

```json
{"query": "Node.js 最新 LTS 版本", "max_results": 5, "time_range": "month"}
```

```json
{"query": "pgfplots addplot", "site": "tex.stackexchange.com"}
```

```json
{"query": "2026 年诺贝尔物理学奖", "topic": "news", "include_answer": true}
```

## 服务与配置

- 内置来源：`searchfree`、`uapis`（免 Key）、`bocha`（博查，需 API Key）、`duckduckgo`（DuckDuckGo API 实例）。默认 `searchfree → uapis`，任一失败自动切换。
- 在「设置」面板中可：
  - 勾选启用的内置来源；
  - 选择 `order`（按顺序优先）或 `random`（每次随机打乱来源顺序）；
  - 填写 Bocha API Key、DuckDuckGo 实例地址；
  - 添加多个自定义来源（Bocha / DuckDuckGo / MCP Server，可各自的地址与 Key）。
- 自定义来源可选类型：
  - `Bocha`：填接口地址与 Key，留空地址用官方接口；
  - `DuckDuckGo`：填实例地址；
  - `MCP Server`：填远程 **Streamable HTTP** 端点（如 `https://example.com/mcp`），可选 Bearer Token、工具名与参数模板。工具名留空时会自动从 `tools/list` 中挑选名称/描述含 `search` 的工具；参数模板支持 `{{query}}`、`{{max_results}}`、`{{site}}`、`{{filetype}}`、`{{time_range}}`、`{{topic}}` 占位符，默认 `{"query":"{{query}}","max_results":"{{max_results}}"}`。MCP 返回的 JSON、结构化结果或 Markdown/裸链接文本都会归一化为搜索结果。
- 配置写入 `data/settings.json`，也可用环境变量：
  - `SEARCH_SOURCES=searchfree,uapis`：启用的内置来源；
  - `SEARCH_MODE=order|random`：选择模式；
  - `BOCHA_API_KEY=...`：博查 Key；
  - `DUCKDUCKGO_API_URL=...`：DuckDuckGo 实例地址；
  - `SEARCH_TIMEOUT_MS=20000`：单次超时；
  - `UAPIS_KEY=...`：uapis 以后要求鉴权时使用。
- 想接自己的搜索服务：在 `src/search.js` 里用 `registerProvider('myapi', fn)` 注册，并把名称加进 `SEARCH_SOURCES`。
- 相同查询 5 分钟内命中内存缓存（切换来源配置后自动失效）。

## 提示

- 结果只是线索，**不要编造摘要里没有的内容**；引用时给出 URL。
- 摘要最多截断到 420 字符；需要完整内容时，把结果里的链接交给 `web_fetch`。
- 搜索服务可能限流或临时不可用；报错后不要用同一参数连续重试，换个关键词或改用已知资料。
- 涉及「最新」「今年」等时效性问题时优先搜索，并在回答中注明信息来源时间。
