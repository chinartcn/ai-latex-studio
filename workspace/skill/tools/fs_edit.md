# fs_edit

修改 workspace/ 内的文本文件，支持**精确局部替换**和**应用 unified diff**，不需要重写整个文件。

## 参数

| 参数 | 类型 | 必填 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| `path` | string | 条件 | — | workspace/ 内的相对路径；用 `old_string` 时必填，`diff` 可从文件头推断 |
| `old_string` | string | 条件 | — | 要替换的原文本，必须与文件完全一致（含缩进与换行） |
| `new_string` | string | 条件 | — | 替换后的文本；传空字符串表示删除 |
| `replace_all` | boolean | 否 | false | 为 true 时替换所有匹配；默认要求唯一匹配 |
| `diff` | string | 条件 | — | unified diff / git diff 文本；与 `old_string`、`diff_path` 三选一 |
| `diff_path` | string | 条件 | — | workspace/ 内的 diff / patch 文件路径；读取后按 diff 应用 |

`old_string/new_string`、`diff`、`diff_path` 至少提供一组。

## 精确替换示例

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

## diff 示例

支持标准 unified diff，也支持 `git diff`（`diff --git` 头、`a/` `b/` 前缀均可）：

```json
{
  "diff": "--- a/notes/todo.md\n+++ b/notes/todo.md\n@@ -1,3 +1,3 @@\n # 待办\n \n-- 写报告\n+- 写报告（已完成）\n"
}
```

```json
{
  "path": "notes/todo.md",
  "diff": "--- original\n+++ modified\n@@ -1 +1 @@\n-old\n+new\n"
}
```

- 多文件 diff 会按文件头依次应用，可用返回结果核对每个文件的增删行数。
- `path` 只在 diff 仅包含一个文件时可用于覆盖文件名；多文件 diff 不能同时传 `path`。
- `diff_path` 适合先把补丁保存成 `patches/fix.diff`，再交给工具应用；文件同样限制在 workspace/ 内，最大 2MB。
- 只支持修改已存在的文件；新建 / 删除文件请用 `fs_write` 或 `node_run`。
- 上下文不匹配时会整体报错，不会写入半成品。

从本地 diff 文件应用：

```json
{
  "diff_path": "patches/fix.diff"
}
```

## 返回

`已编辑 src/app.js（替换 1 处）` 或 `已应用 diff：notes/todo.md（+2 -1）`。

## 注意

- 只能修改 workspace/ 内文件；越界路径会被拒绝。
- `old_string` 默认要求**唯一**：匹配 0 处会报错，匹配多处会提示补充上下文或使用 `replace_all`。
- 必须提供完整、连续的原文本，不能只写一行的一部分；不确定内容时先用 `fs_read` 查看。
- 新建文件、整文件重写或追加内容请用 `fs_write`。
- 编辑后文件上限 2MB。
- diff 由内置 jsdiff（MIT）解析，无需安装依赖。
