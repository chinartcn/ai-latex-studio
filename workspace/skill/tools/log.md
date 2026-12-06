# log

全局日志。写入后所有对话、widget、扩展和前端读到的都是同一份日志。

## 参数

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `action` | string | 否 | `write`（默认）写入；`read` 读取；`clear` 清空全部日志 |
| `message` | string | write 时是 | 日志正文 |
| `level` | string | 否 | `debug` / `info` / `warn` / `error`，write 默认 `info`；read 时作为级别过滤 |
| `source` | string | 否 | 来源标记，默认 `ai`；read 时按包含匹配过滤 |
| `data` | any | 否 | 附加数据（对象 / 数组 / 字符串），超过 8KB 会截断 |
| `limit` | number | 否 | read 最多返回条数，默认 50，最大 500 |
| `since` | string | 否 | read 只返回该 ISO 时间之后的日志 |
| `order` | string | 否 | read 排序：`desc`（默认，最新在前）/ `asc` |

## 示例

写入：

```json
{
  "action": "write",
  "level": "info",
  "source": "build",
  "message": "依赖安装完成",
  "data": { "packages": 42 }
}
```

读取最近 10 条 `warn` 及以上？`level` 是精确匹配，只能一次看一个级别：

```json
{ "action": "read", "level": "warn", "limit": 10 }
```

清空：

```json
{ "action": "clear" }
```

读取返回示例：

```text
[2026-12-06T10:00:00.000Z] [info] build：依赖安装完成 {"packages":42}
```

## 其它调用方

- 前端 / 脚本：`GET /api/logs?limit=50&level=info&source=build`、`POST /api/logs`、`DELETE /api/logs`（已开放 CORS）。
- widget：`ore.log('消息', { level, source, data })` 写入；`ore.log.read({ limit, level, source, since })` 读取；`ore.log.clear()` 清空。
- 扩展：同样使用 `ore.log(...)` / `ore.log.read(...)`。

## 注意

- 日志是全局共享的，不要写入密钥、Token 等敏感信息。
- 默认保留最近 2000 条，超出后旧日志会被丢弃。
- 这是调试 / 交接用途，不是长期记忆；需要长期保存的信息用 `remember`。
