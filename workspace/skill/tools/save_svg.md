# save_svg

把已经在对话中编译好的 SVG 保存到 `workspace/` 里的本地文件。

## 参数

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `id` | string | 是 | 产物 id：`math_xxx`（`latex_render` / `math_plot` / `math_symbolic` / `math` 的编译结果）或 `svg_xxx` |
| `path` | string | 是 | `workspace/` 内的保存路径，必须以 `.svg` 结尾，例如 `figures/plot.svg` |

## 示例

```json
{"id": "math_ab12cd34ef", "path": "figures/plot.svg"}
```

返回：

```
已保存 SVG 到 workspace/figures/plot.svg（12345 字符）。可在 render_ui 中用 ore.svg("figures/plot.svg") 内嵌。
```

## 与 render_ui 配合

1. 先编译图：

```json
{"operation": "diff", "expression": "x^3", "render": true}
```

2. 用返回的 `math_id` 保存：

```json
{"id": "math_xxx", "path": "figures/diff.svg"}
```

3. 在 `render_ui` 的 JS 中内嵌：

```js
function render({ ore }) {
  ore.mount(
    ore.card({
      title: '导数图像',
      body: ore.cardBody(
        ore.katex('f\'(x)=3x^2', { displayMode: true }) +
        ore.svg('figures/diff.svg', { height: 180 })
      ),
    })
  );
}
```

## 注意

- 只能保存当前会话里存在的 `math_` / `svg_` 产物。
- `path` 只能是 `workspace/` 内的相对路径，不能越出工作区。
- 已存在同名文件会被覆盖。
- 保存后的文件可以用 `fs_read` 读取（文本），也可以用 `ore.svg` 在界面里内嵌。
