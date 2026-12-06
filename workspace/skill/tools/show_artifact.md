# show_artifact

把当前会话里已有的产物（公式图 / TikZ / 函数图 / SVG / 任意上传文件 / 后台任务）以**卡片**形式展示在聊天里。卡片自带预览；用户可以直接查看、下载、复制源码或发送到编辑器。

文件类产物（zip / pdf / 表格等无法预览的格式）只显示名称、类型与大小，点击「查看文件」会在应用内打开文件查看面板：文本 / Markdown / SVG / 图片直接显示，Markdown 用内置渲染器排版，二进制文件提示下载。

适合在 `latex_render` / `math_plot` 生成图形后，主动把结果呈现给用户，而不是只在正文里贴一段 SVG。

## 参数

| 参数 | 类型 | 必填 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| `id` | string | 是 | — | 产物 id（`math_xxx`、`svg_xxx`、上传文件 id），或 workspace 相对路径（`notes/report.md`、`file:feedback/a.md`） |
| `float` | boolean | 否 | `false` | `true` 时以悬浮窗展示；默认内联在当前消息里 |

## 示例

```json
{"id": "math_e5f6g7h8"}
```

```json
{"id": "svg_1234abcd", "float": true}
```

```json
{"id": "feedback/ore-api-pitfalls.md"}
```

```json
{"id": "file:notes/report.pdf"}
```

workspace 文件会按扩展名识别类型；图片 / SVG 有预览，其他文件显示名称、类型、大小，并提供查看与下载。

## 返回

```
已展示产物卡片 math_e5f6g7h8（函数图「sin(x)」）。用户可直接在卡片里放大查看、下载、复制源码或发送到编辑器。
```

id 不存在时返回：`未找到产物：...。可先调用 list_artifacts 查看当前会话的产物 id。`

## 卡片能力

| 操作 | 行为 |
| --- | --- |
| 点击预览 | 打开大图遮罩，点击任意处关闭 |
| 下载 | SVG 图下载 `.svg`；公式/TikZ 下载 `.tex`；任务下载 `.txt` |
| 复制源码 | 把 TeX / SVG / 代码写入剪贴板 |
| 发送到编辑器 | 仅含 LaTeX 源码的产物显示；打开编辑器分屏并填入源码 |

## 注意事项

- 先 `list_artifacts` 拿准确 id，不要凭前缀猜；也可以直接传 workspace 相对路径，不必先上传。
- 只有当前会话的产物可展示；`job_` 产物没有图形预览，但可下载代码。
- 文件类产物（`file`）没有内联预览，卡片只显示元信息，点「查看文件」打开、点「下载文件」保存。
- 只是展示，不修改产物本身；要重新编译或再次运行用 `reuse_artifact`。
- 与 `render_ui` 的区别：`show_artifact` 是**只读展示卡**；`render_ui` 用于可交互界面。

## 常见错误

- **不支持 http(s) URL**：`id` 只能是会话产物 id、workspace 相对路径或 `file:路径`；网盘/网页链接请先下载到 workspace。
- **路径写成绝对路径**：`/home/...`、`C:\...` 会被拒绝；写相对 workspace 的路径，如 `figures/a.svg`。
- **换会话后找不到旧产物**：产物按会话隔离，需要回到原会话或用 workspace 文件路径。
- **对不存在/拼错的 id 反复重试**：先 `list_artifacts` 或 `fs_list` 确认。
- **把 `show_artifacts` 当成 `show_artifact` 传单个 id**：集合卡片必须传 `items` 数组。

## 集合卡片：`show_artifacts`

把多个产物汇总到一张「产物集合卡片」，每项可单独查看 / 下载，支持混用会话产物与 workspace 文件路径。

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `items` | string[] | 是 | 产物 id 或 workspace 相对路径，最多 50 项 |
| `title` | string | 否 | 集合标题，默认「产物集合」 |
| `float` | boolean | 否 | 以悬浮窗展示，默认内联 |

```json
{
  "title": "接口文档与示例",
  "items": ["feedback/ore-api-pitfalls.md", "file:notes/report.pdf", "math_e5f6g7h8"]
}
```

- 解析顺序与会话产物一致：先按 id 查，查不到再当作 workspace 路径。
- 找不到的项不会中断，会在返回值里列出未找到的 id。
- 每项的「查看」会打开文件查看面板：文本 / Markdown / SVG / 图片直接渲染，二进制提示下载。
