# list_artifacts

列出当前对话里所有带 id 的产物，是查找和复用结果的入口。

## 参数

| 参数 | 类型 | 必填 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| `kind` | string | 否 | 全部 | `job` / `latex` / `svg` / `ui` / `ask` / `file` |
| `limit` | number | 否 | 60 | 最多列多少个，范围 1–200 |

## 示例

```json
{}
```

```json
{"kind": "job", "limit": 20}
```

## 返回

每行一个产物：

```
- job_ab12cd34 [后台任务] done console.log('hi')
- math_e5f6g7h8 [LaTeX] 导数定义
- svg_1234abcd [SVG] SVG 图形
- 3f2a9c1b4d5e6f70 [界面] answered 满意度调查
- ask_qq11ww22 [提问] answered 导出格式选哪种？
```

末尾提示：用 `inspect_artifact` 查看详情，用 `reuse_artifact` 再次调用。

没有产物时返回：`当前对话还没有可用 id 的产物。`

## 类别说明

| kind | 来源 | 状态 |
| --- | --- | --- |
| `job` | `node_run` 后台任务 | running/done/error/timeout/interrupted |
| `latex` | `latex_render` / `math_plot` 编译结果 | ready |
| `svg` | 消息里的 SVG 代码块 | — |
| `ui` | `render_ui` 创建的界面 | active/answered/expired |
| `ask` | `ask_user` 提问 | answered/timeout/pending |
| `file` | 用户上传的任意文件（图片 / zip / pdf / 表格等） | 类型或 ready |

## 注意

- 只覆盖当前对话；换会话后看不到旧产物。
- 产物 id 前缀用于区分类型，传给 `inspect_artifact` / `reuse_artifact` 时要完整。
- 需要找最近的任务或界面时，先调用本工具比凭记忆猜 id 更可靠。
