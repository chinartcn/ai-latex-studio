# fs_write

在 workspace/ 内写入文本文件，自动创建子目录。

## 参数

| 参数 | 类型 | 必填 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| `path` | string | 是 | — | workspace/ 内的相对路径 |
| `content` | string | 是 | — | 要写入的完整文本 |
| `append` | boolean | 否 | false | true 时追加到末尾，否则覆盖 |

## 示例

```json
{"path": "notes/todo.md", "content": "# 待办\n\n- 写报告\n"}
```

```json
{"path": "logs/run.log", "content": "追加一行\n", "append": true}
```

## 返回

`已写入 notes/todo.md（123 字节）` 或 `已追加 logs/run.log（45 字节）`。

## 注意

- 只能写 workspace/ 内相对路径。
- 路径也接受 `workspace/` 前缀：`workspace/notes/a.md` 会写到根目录的 `notes/a.md`，不会生成嵌套的 `workspace/workspace/`。
- 单次内容上限 2MB；更大内容请拆分或改用 `node_run`。
- 父目录不存在会自动创建。
- 默认覆盖；需要保留原内容时传 `append:true`。
- 不要改写 `skill/` 下的预置参考文件。
