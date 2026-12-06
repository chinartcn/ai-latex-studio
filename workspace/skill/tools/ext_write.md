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

`slot` 可选 `topbar.actions`、`sidebar.tools`、`chat.belowComposer`、`statusbar`。`page` 指向扩展内 HTML，以 iframe 沙箱运行。

扩展页面与宿主同源，可使用 `localStorage` / `IndexedDB` 保存本地状态，也可用 `<a download>` 或 `URL.createObjectURL` 触发下载（iframe 已允许 downloads）。

## 面板读取扩展数据（重要）

入口通过 `ctx.store` 写入的数据会保存为 `store.json`。面板不要直接读文件，使用平台注入的接口：

- `window.__ORE_EXT_STORE__`：页面加载时的最新数据快照；
- `window.oreExt.getStore()`：返回 `Promise<{ id, store }>`；
- `window.addEventListener('ore:store', ...)`：平台约每 2 秒推送一次最新 store。

示例（放在 `ui/panel.html` 或 `manifest.ui[].html`）：

```html
<div id="stats"></div>
<script>
  function render(store) {
    document.getElementById('stats').textContent =
      `工具调用 ${store.toolCalls || 0} 次`;
  }
  render(window.__ORE_EXT_STORE__ || {});
  window.addEventListener('ore:store', (e) => render(e.detail || {}));
</script>
```

如果面板要展示实时数据，只需监听 `ore:store`；不要自己轮询 `store.json`。

## 扩展页面 → AI / 窗口

面板 iframe 内可用 `window.ore`（内联 HTML 与页面 HTML 都可用）：

- `ore.requestAI('打开时钟悬浮窗')`：等价于用户发了一条消息，立即触发主 agent。
- `ore.openWindow({ title, html, js, float: { x, y, w, h } })`：直接创建并显示悬浮窗，返回 `{ widgetId }`。
- `ore.pageAction('openWindow', { widgetId: '已有组件id' })`：把已有组件作为悬浮窗打开。
- `ore.pageAction('openWindow', { title, html, js, float })`：与 `ore.openWindow` 等价。
- `ore.emit(action, payload)`：把事件排队给主 agent，在下一次模型调用（或当前生成下一轮）注入，不会显示成用户消息。
- `ore.getInfo()`：读取当前会话/生成/主题/悬浮窗等页面状态。
- `ore.pageAction(action, payload)`：通用页面操作，如 `sendMessage`、`setDraft`、`closeWindow`、`openSettings`、`refresh`。
- `ore.updateWidget(widgetId, { data, html, js, title })`：更新组件内容并实时推送；只改 `data` 不会重载 iframe。
- `ore.onPush(fn)`：接收后台任务/扩展推送到本组件的 `data`。
- `ore.postMessage(targetWidgetId, { action, payload })`：直接给另一个 widget/扩展发消息，不经过 AI。
- `ore.onMessage(fn)`：接收其它 widget/扩展发来的消息 `{ from, action, payload }`。
- `ore.notify({ title, body, onClick })`：浏览器通知（首次会请求权限）；`onClick` 可为函数，点击通知时在本页面触发。
- `ore.clipboard.write(text)` / `ore.clipboard.read()`：读写剪贴板。
- `ore.pickFile({ accept, multiple })`：选择文件并上传，返回 `{ files, path, absPath }`。

```js
ore.onPush((data) => { document.getElementById('log').textContent = data.text; });
ore.postMessage('w_target', { action: 'setTime', payload: { tz: 'UTC' } });
await ore.updateWidget('w_xxx', { data: { progress: 42 } });
await ore.notify({ title: '任务完成', body: '导出成功' });
```

```js
await ore.openWindow({ title: '时钟', html: '<div id="clock"></div>', js: '...', float: { x: 120, y: 80, w: 320, h: 220 } });
await ore.pageAction('openWindow', { widgetId: 'w_xxx' });
await ore.requestAI('用刚才的统计结果生成一份总结');
```

## 入口侧 UI 钩子

扩展入口（服务端）也可以直接创建窗口：

```js
ctx.hooks.emit('ui:openWindow', { title: '面板', html: '<div>...</div>', js: '...', float: { x: 80, y: 80, w: 360, h: 260 } });
ctx.hooks.emit('ui:closeWindow', { widgetId: 'w_xxx' });
```

`conversationId` 可省略，默认使用最近的会话。窗口会写入服务端组件存储，前端轮询后自动显示。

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
- `ctx.setInterval(fn, ms)` / `ctx.setTimeout(fn, ms)`：宿主管理生命周期，扩展禁用/卸载时自动清理；
- `ctx.clearInterval(handle)` / `ctx.clearTimeout(handle)`；
- `ctx.updateWidget(widgetId, { data, html, js, title })`：推送组件更新；
- `ctx.workspace`：workspace 绝对路径；
- `ctx.log(...)`。

内置观察钩子：`chat:start`、`chat:done`、`chat:error`、`message:user`、`message:assistant`、`tool:before`、`tool:after`、`conversation:create`。

## 返回

保存结果、扩展状态与文件列表。启用时会立即加载，并在页面槽位中出现 UI。
