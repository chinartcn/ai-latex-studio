# fs_list

列出 workspace/ 内的文件与子目录。

## 参数

| 参数 | 类型 | 必填 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| `path` | string | 否 | `.` | workspace/ 内的相对路径 |
| `recursive` | boolean | 否 | false | 是否递归列出（最多 5 层） |

## 示例

```json
{"path": "skill"}
```

```json
{"path": ".", "recursive": true}
```

## 返回

首行说明路径基准，之后每行一个条目，目录带 `/`，文件带大小：

```
workspace/ 内路径（可直接作为 fs_read / fs_write 的 path）：
skill/
skill/LaTeX/README.md  4021 B
```

空目录返回 `（空目录）`；单文件路径会直接返回该文件。

## 注意

- 返回的路径可直接用作 `fs_read` / `fs_write` 的 `path`。
- 自动跳过 `.runtime` 内部目录。
- 最多返回 800 条。
- 递归深度上限 5 层。
- 路径不存在会报错：`路径不存在：...`。
- 查看预置资料时，先 `fs_list("skill", {recursive:true})`。
