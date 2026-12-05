# inspect_artifact

按 id 查看产物详情。

## 参数

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `id` | string | 是 | 产物 id，如 `job_xxx`、`math_xxx`、`svg_xxx`、`ask_xxx` 或 widget id |

## 各类型返回

### job_（后台任务）

状态、退出码、耗时、开始/结束时间、代码（截断）、stdout、stderr。仍在运行时提示暂无输出。

### math_（LaTeX / 函数图）

`math_id`、标题、SVG 字符数、LaTeX 源码。

### svg_（SVG 图形）

`svg_id`、大小、SVG 源码（截断约 8000 字符）。

### ui（交互界面）

`widget_id`、标题、模式、状态、版本、模板、JS（截断约 2500 字符）。

### ask_（提问）

`ask_id`、问题、选项、状态（已回答/已超时/等待回答）、回答内容。

## 示例

```json
{"id": "job_ab12cd34"}
```

```json
{"id": "math_e5f6g7h8"}
```

## 注意

- id 不存在返回：`未找到 id：...`。
- 先 `list_artifacts` 拿到准确 id。
- 只查看，不产生副作用；需要重新运行或再次展示用 `reuse_artifact`。
- 输出有截断，完整内容用 `reuse_artifact` 返回或从文件读取。
