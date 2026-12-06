# fs_edit

对 workspace/ 内的文本文件做**精确局部替换**，不需要重写整个文件。

## 参数

| 参数 | 类型 | 必填 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| `path` | string | 是 | — | workspace/ 内的相对路径 |
| `old_string` | string | 是 | — | 要替换的原文本，必须与文件完全一致（含缩进与换行） |
| `new_string` | string | 是 | — | 替换后的文本；传空字符串表示删除 |
| `replace_all` | boolean | 否 | false | 为 true 时替换所有匹配；默认要求唯一匹配 |

## 示例

```json
{
  "path": "src/app.js",
  "old_string": "const port = 3000;",
  "new_string": "const port = 4000;"
}
```

批量替换：

```json
{
  "path": "notes/todo.md",
  "old_string": "- [ ]",
  "new_string": "- [x]",
  "replace_all": true
}
```

## 返回

`已编辑 src/app.js（替换 1 处）`。

## 注意

- 只能修改 workspace/ 内文件；越界路径会被拒绝。
- 默认要求 `old_string` **唯一**：匹配 0 处会报错，匹配多处会提示补充上下文或使用 `replace_all`。
- 必须提供完整、连续的原文本，不能只写一行的一部分；不确定内容时先用 `fs_read` 查看。
- 新建文件、整文件重写或追加内容请用 `fs_write`。
- 编辑后文件上限 2MB。
