# ext_write

创建或更新一个扩展：写入 `manifest.json` 和扩展文件。

## 参数

| 参数 | 类型 | 说明 |
| --- | --- | --- |
| `id` | string | 必填，仅字母数字点下划线短横线 |
| `name` | string | 显示名称 |
| `description` | string | 用途说明 |
| `version` | string | 版本号，默认 1.0.0 |
| `enabled` | boolean | 写入后是否立即启用 |
| `manifest` | object | 额外 manifest 片段，例如 `ui` 数组 |
| `files` | array | `[{ path, content }]`，path 为扩展目录内相对路径 |

## manifest.ui

```json
{
  "slot": "sidebar.tools",
  "title": "面板标题",
  "page": "ui/panel.html",
  "height": 220,
  "width": 280
}
```

`slot` 可选 `topbar.actions`、`sidebar.tools`、`chat.belowComposer`。`page` 指向扩展内 HTML，以 iframe 沙箱运行。

## 扩展入口

入口文件（默认 `index.js`）是 ESM 模块，导出 `activate(ctx)`，可选返回清理函数：

```js
export function activate(ctx) {
  ctx.hooks.on('chat:done', (payload) => { /* ... */ });
  return () => { /* deactivate */ };
}
```

`ctx` 提供：

- `ctx.hooks.on(name, fn)`：订阅钩子；
- `ctx.hooks.emit(name, payload)`：触发自定义钩子；
- `ctx.store.get/set/delete`：持久化少量 JSON 数据；
- `ctx.workspace`：workspace 绝对路径；
- `ctx.log(...)`。

内置观察钩子：`chat:start`、`chat:done`、`chat:error`、`message:user`、`message:assistant`、`tool:before`、`tool:after`、`conversation:create`。

## 返回

保存结果、扩展状态与文件列表。启用时会立即加载，并在页面槽位中出现 UI。
