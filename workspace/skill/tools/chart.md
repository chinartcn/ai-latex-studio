# chart

用 Chart.js 在对话中直接展示图表。支持柱状图、折线图、饼图、环形图、雷达图、极坐标图、散点图与气泡图。

## 参数

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `type` | string | 否 | `bar`（默认）/ `line` / `pie` / `doughnut` / `radar` / `polarArea` / `scatter` / `bubble` |
| `title` | string | 否 | 图表标题 |
| `data` | object / array | 二选一 | `{labels, datasets}`、记录数组，或 `{labels, series:[{name,data}]}` |
| `file` | string | 二选一 | `workspace/` 内的 `.json` / `.csv` / `.tsv` 文件 |
| `options` | object | 否 | Chart.js `options`，会与主题默认值合并 |
| `height` | number | 否 | 画布高度，默认 320，范围 160–800 |
| `placement` | string | 否 | `inline`（默认，显示在对话里）/ `float`（页面悬浮窗） |
| `float` | object | 否 | `placement=float` 时的初始位置 `{x,y,w,h}` |

## 示例

### 记录数组

```json
{
  "type": "bar",
  "title": "月度销售",
  "data": [
    { "month": "1月", "sales": 12 },
    { "month": "2月", "sales": 18 },
    { "month": "3月", "sales": 9 }
  ]
}
```

第一列文本字段作为标签，其余数值字段各成一个数据系列。

### Chart.js 原生结构

```json
{
  "type": "line",
  "data": {
    "labels": ["1月", "2月", "3月"],
    "datasets": [
      { "label": "线上", "data": [12, 18, 9] },
      { "label": "线下", "data": [8, 11, 14] }
    ]
  }
}
```

### 从本地文件读取

CSV（首行表头）：

```csv
month,sales,profit
1月,12,3
2月,18,5
3月,9,2
```

```json
{ "type": "line", "file": "data/sales.csv", "title": "销售趋势" }
```

JSON 文件可直接放 Chart.js 配置或记录数组。

## 返回

返回 `widget_id`，图表作为内联组件展示；之后可用 `list_ui` 找到它，或用 `render_ui` 传 `widget_id` 修改。

## 注意

- 数据文件限制 2MB，只读取 `workspace/` 内的文件。
- 散点 / 气泡图的数据点应使用 Chart.js 的 `{x,y}` / `{x,y,r}` 结构。
- 图表由前端 Chart.js 渲染，不是静态图片；主题切换会自动使用当前文字/网格颜色。
- 在 widget 里手写图表时可直接用全局 `Chart` 或 `ore.chart(canvas, config)`。
