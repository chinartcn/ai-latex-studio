# fs_read

读取 workspace/ 内的文本文件，返回带行号的内容。

## 参数

| 参数 | 类型 | 必填 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| `path` | string | 是 | — | workspace/ 内的相对路径 |
| `offset` | number | 否 | 1 | 起始行号（从 1 开始） |
| `limit` | number | 否 | 400 | 读取行数，最大 4000 |

## 示例

```json
{"path": "notes/todo.md"}
```

```json
{"path": "skill/tools/render_ui.md", "offset": 1, "limit": 120}
```

## 返回

首行是文件信息：

```
notes/todo.md（共 42 行）
    1 | 第一行内容
    2 | 第二行内容
```

如果未读完，会注明范围：`（共 42 行，以下为第 1-120 行）`。

## 注意

- 只能读 workspace/ 内的相对路径；`../` 或绝对路径会被拒绝。
- 路径也接受 `workspace/` 前缀，例如 `workspace/notes/todo.md` 等同于 `notes/todo.md`。
- 找不到文件时会按文件名在 workspace 内自动定位；只有唯一的同名文件才自动使用，多个同名会提示写完整路径。
- 单文件上限 2MB；超出请改用 `node_run` 分块处理。
- 目录不能读，请用 `fs_list`。
- 行号前缀方便后续用 `offset` 续读。
- 预置资料在 `skill/` 下，可按需读取。
