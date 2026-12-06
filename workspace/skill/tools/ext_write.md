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

## manifest.topbar（自定义顶栏显示）

顶栏默认只固定「同步 / 编辑器 / ⌘K」，其余动作收在「⋯ 菜单」。扩展可以调整显示哪些内置动作：

```json
{ "topbar": { "pinned": ["windows", "artifacts"], "hide": ["skill", "memory"] } }
```

- `pinned`：额外固定到顶栏的动作 id。
- `hide`：从顶栏和菜单中隐藏的动作 id（对默认固定项也生效）。
- 也可简写为数组 `"topbar": ["windows"]`，等价于只设置 `pinned`。

可用动作 id：`sync`、`editor`、`palette`、`windows`、`artifacts`、`theme`、`memory`、`skill`、`extensions`、`settings`。
`manifest.ui` 中 `slot="topbar.actions"` 的扩展按钮始终显示在顶栏；不需要时不要声明该槽位。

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
- `ore.pickFile({ accept, multiple })`：选择文件并上传，返回 `{ files, path, absPath }`；
- `ore.openLink(url)`：在宿主新标签页打开 http/https 链接（沙箱内 `window.open` 会被拦截，请用这个）；
- `ore.download(filename, contentOrBlob, mime?)`：触发下载（扩展页面也可用，Blob / ArrayBuffer / 文本均可）。
- `ore.importJS(path, { module })`：加载 `workspace/` 里写好的本地 JS（页面与 workspace 同源）；
- `ore.tailwind(classes?)`：手动刷新 Tailwind；扩展页面的 class 也会自动增量编译；
- `ore.lit` / `window.Lit`：Lit 运行时（`html` / `OreElement` / `repeat` …），可在扩展页面直接写自定义元素组件，见 [lit.md](lit.md)。
- `window.math` / `window.mathjs` / `window.nerdamer`（以及 `ore.mathjs` / `ore.nerdamer`）：mathjs 与 nerdamer 已全局挂载，无需 CDN 或 `importJS`。

```js
ore.onPush((data) => { document.getElementById('log').textContent = data.text; });
ore.postMessage('w_target', { action: 'setTime', payload: { tz: 'UTC' } });
await ore.updateWidget('w_xxx', { data: { progress: 42 } });
await ore.notify({ title: '任务完成', body: '导出成功' });
```

> 扩展页面只提供上面这些 `ore` 方法（`requestAI/openWindow/openLink/importJS/tailwind/lit/pageAction/emit/getInfo/getStore/updateWidget/notify/postMessage/onMessage/onPush/pickFile/clipboard/download`）。
> 扩展页面可直接使用 Tailwind class，平台会自动按需编译，无需引入 CSS 文件。
> `ore.state/form/toast/confirm/store/theme/icon/debug` 等完整运行时 API **只在内联 widget / 悬浮窗里可用**（`download` 在扩展页面由宿主转发，可用）。
> 需要复杂交互时，用 `ore.openWindow({ title, html, js })` 创建一个 widget，在 widget 内使用完整 API（见 [ore-api.md](ore-api.md)）。
> 扩展自己的数据请用 `ctx.store`（入口）或 `ore.getStore()` / `ore:store`（页面），不要用 `ore.store`。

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

> 扩展创建的悬浮窗带 `extId`，属于扩展本身，**在所有会话中都可见**；切换对话后仍能通过同一个 `widgetId` 打开、更新和关闭。只有扩展窗口拥有这种全局可见性，`render_ui` 创建的内联组件仍按会话隔离。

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
- `ctx.libs`：内置库，直接使用 `ctx.libs.showdown`、`ctx.libs.jszip` / `ctx.libs.JSZip`、`ctx.libs.katex`、`ctx.libs.mathjs`、`ctx.libs.nerdamer`；
- `ctx.lib(name)`：按名称取内置库，未开放的名字会抛错；
- `ctx.importJS(relPath)`：从 `workspace/` 导入本地 ESM 模块（返回 `import()` 结果），适合放可复用的工具函数；
- `ctx.workspace`：workspace 绝对路径；
- `ctx.log(...)`。

```js
export function activate(ctx) {
  const zip = new ctx.libs.JSZip();
  const html = new ctx.libs.showdown.Converter().makeHtml('# 标题');
  ctx.store.set('last', { html, at: Date.now() });
}
```

内置观察钩子：`chat:start`、`chat:done`、`chat:error`、`message:user`、`message:assistant`、`tool:before`、`tool:after`、`history:compacted`、`conversation:create`；另有可改写钩子 `history:compact`（见下）。

### 自定义工具历史压缩（`history:compact`）

服务端默认每 15 轮触发一次工具调用历史压缩，保留最近 10 轮明细。扩展可订阅可改写钩子 `history:compact` 来定制：

```js
export function activate(ctx) {
  ctx.hooks.on('history:compact', ({ messages, keepRounds }) => {
    // 返回对象可覆盖保留轮次或直接给出改写后的消息数组
    return { keepRounds: 6, messages };
  });
  ctx.hooks.on('history:compacted', ({ round, removed }) => {
    ctx.log('已压缩', round, '轮中的', removed, '次工具调用');
  });
}
```

- 钩子参数：`{ conversationId, round, keepRounds, interval, messages }`；
- 返回值：消息数组，或 `{ messages?, keepRounds?, interval? }`；不返回则沿用默认逻辑；
- 返回 `messages` 时由扩展自行删除/保留 `message.tools`，宿主不再二次处理。

## 返回

保存结果、扩展状态与文件列表。启用时会立即加载，并在页面槽位中出现 UI。

## 常见错误

- **id 不合法**：只能字母数字开头，包含字母数字、点、下划线、短横线，最长 64；不要用中文或空格。
- **`enabled:true` 但没写入口文件**：默认入口是 `index.js` 且必须导出 `activate(ctx)`；缺失时状态会显示「入口文件不存在：index.js」。
- **`files[].path` 越界**：只能是扩展目录内的相对路径，禁止 `../` 或绝对路径。
- **manifest.ui 的 `page` 写错**：必须是扩展内 HTML 相对路径（如 `ui/panel.html`），且文件要在 `files` 里同时写入。
- **面板里用 `ore.store`**：扩展页面没有 widget 的 `ore.store`；读扩展数据用 `ore.getStore()` / `window.__ORE_EXT_STORE__`，写数据在入口里用 `ctx.store`。
- **钩子里做重活**：`tool:after`、`message:assistant` 等钩子会等待完成；耗时任务用 `ctx.setTimeout` 延后执行，避免拖慢对话。
