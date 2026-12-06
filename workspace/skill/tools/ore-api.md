# Widget 运行时 API 参考（`ore.*`）

适用：`render_ui` 创建的内联界面 / 悬浮窗，以及扩展注入页面里的 iframe。
运行时版本：**1.9.0**。所有 API 都挂在全局 `ore` 上；常用方法另有全局同名函数兜底，但**始终推荐写 `ore.xxx(...)`**（`title` 与 `window.title` 冲突，必须带前缀）。

> 一句话心智模型：`ore.xxx()` 分两类——
> **返回 HTML 字符串**的组件构造函数（`button/card/katex/...`），和**执行动作 / 读写状态**的函数（`mount/state/pageAction/...`）。
> 先拼 HTML → `mount` 一次；之后只改变化的部分（`state.bind` / `patch`），不要整块重渲染。

## 0. 快速索引

| 需求 | 用这些 |
| --- | --- |
| 拼界面 | `ore.card` `ore.title` `ore.text` `ore.button` `ore.row/col` `ore.list` `ore.table`… |
| 挂到页面 | `ore.mount(html)` / `ore.append(html)` / `ore.patch(sel, html)` |
| 数据变化 | `ore.state({...})` → `.bind(sel, fn)` / `.set({...})` |
| 表单取值 | `ore.form({...}).bind(root)` → `.values` |
| 定时器清理 | `ore.onDestroy(fn)` / `ore.onVisible(fn)` |
| 和 AI 交互 | `ore.emit(action, payload)` / `ore.on(action, fn)` |
| 控制页面 | `ore.pageAction('setDraft', {...})` / `ore.requestAI(text)` |
| 窗口管理 | `ore.windows.open/close/resize/list` |
| 读页面状态 | `ore.pageInfo()` / `ore.onPage(event, fn)` |
| 主题 | `ore.theme()` / `ore.themeVar('--ore-text')` |
| 持久化 | `ore.store.set/get/remove/keys`（widget 私有）/ `ore.sharedStore`（跨 widget） |
| 全局日志 | `ore.log(msg, {level, source, data})` / `ore.log.read(opts)` / `ore.log.clear()` |
| 图表 | `ore.chart(canvas, config)` / `ore.Chart`（内置 Chart.js） |
| 服务端画布 | `ore.canvas.create(opts)` / `ore.canvas.draw(id, ops)` / `ore.canvas.imageUrl(id)` |
| 反馈 | `ore.toast` / `ore.confirm` / `ore.notify` |
| 导出 | `ore.download` / `ore.clipboard.write` |
| 样式 | 直接写 Tailwind class；`ore.tailwind(...)` 手动刷新 |
| 复杂交互 UI | `ore.lit`（`html / OreElement / repeat / classMap`），见 [lit.md](lit.md) |
| 复用本地 JS | `ore.importJS('libs/x.js')`（相对 workspace） |
| 读 workspace 文件 | `ore.readFile(path, {as})` / `ore.readText` / `ore.readJSON` |
| 管理 workspace 文件 | `ore.fs.list/read/write/delete/rename/mkdir/url` |
| 读写 zip | `new JSZip()` / `ore.JSZip`（内置，无需导入） |
| 数学计算 | `math` / `mathjs` / `ore.mathjs`（mathjs）、`nerdamer` / `ore.nerdamer`（符号运算） |
| 调试 | `ore.console.*` / `ore.debug(true)` / `ore.supports(name)` |

---

## 1. 渲染与组件（返回 HTML 字符串）

这些函数**返回字符串**，需要拼进 `mount/append/patch` 或 `card.body` 才会显示。
除特别标注「保留 HTML」的参数外，文本参数都会自动做 HTML 转义。

### 文本与结构

| API | 说明 |
| --- | --- |
| `ore.title(text, sub?)` | 二级标题 + 可选副标题 |
| `ore.heading(text, level?)` | 标题，level 1–6，默认 2；别名 `h1/h2/h3` |
| `ore.text(content)` | 段落；别名 `paragraph` |
| `ore.muted(text)` | 灰色说明文字 |
| `ore.label(text)` | 小号字段标签 |
| `ore.tag(text, variant?)` | 标签；variant 如 `primary` `success` `warning` `error` |
| `ore.divider()` | 分隔线 |
| `ore.br()` | 空 8px（= `space(8)`） |
| `ore.space(h)` | 垂直间距，0–200px |
| `ore.list(items)` | 无序列表；`['a','b']` 或 `[{text:'a'}]` |
| `ore.table(opts)` | 表格，见下；也支持 `ore.table(['列A','列B'], [['a',1],['b',2]])` |
| `ore.row(html)` / `ore.col(html)` | 横向 / 纵向布局容器（**保留 HTML**） |

### `ore.table` 表格

```js
// columns 可传字符串数组，或 {key,label,align,width,html,render} 对象数组
ore.table({
  columns: [
    { key: 'name', label: '名称' },
    { key: 'score', label: '分数', align: 'right', width: 80 },
    { key: 'note', label: '备注', html: true },           // 保留 HTML
    { label: '操作', render: (_, row) => row.name + '!' } // 渲染结果默认转义
  ],
  rows: [{ name: 'A', score: 90, note: '<b>好</b>' }],
  caption: '成绩单', striped: true, compact: false, empty: '暂无数据'
});
```

- `rows` 支持数组行（与 columns 按下标对应）或对象行（按 `key` 取值）；
- 默认所有单元格转义；确需 HTML 时给该列加 `html: true`；
- 返回 HTML 字符串，交给 `ore.mount()` / `ore.append()`。

### 卡片与表单控件

| API | 参数 | 说明 |
| --- | --- | --- |
| `ore.card(o)` | `{title, desc, body, footer}` | 卡片；`body/footer` **保留 HTML** |
| `ore.cardBody(html)` | html | 卡片正文容器（**保留 HTML**，公式可用） |
| `ore.button(o)` | `{label, action, payload, color, block}` | 点击后触发 `action`；`color: primary/success/warning/error`；`block` 占满宽度 |
| `ore.input(o)` | `{name, type, placeholder, value}` | 单行输入 |
| `ore.textarea(o)` | `{name, placeholder, value}` | 多行输入 |
| `ore.checkbox(o)` | `{name, label, value, checked}` | 复选；多个同名 + `data-multi="1"` 时表单取数组 |
| `ore.radio(o)` | `{name, label, value, checked}` | 单选 |
| `ore.rating(o)` | `{name, max, value}` | 星级，max 2–10，默认 5 |
| `ore.select(o)` | `{name, options, value, placeholder}` | options 支持 `['a']` 或 `[{label,value}]` |

### 公式与图形

| API | 说明 |
| --- | --- |
| `ore.katex(tex, {displayMode, output})` | 返回 KaTeX HTML；别名 `math`。HTML 里的 `$...$`、`$$...$$` 会自动渲染 |
| `ore.svg(path, {width, height, style, className, alt})` | 内嵌 `workspace/` 里的 SVG 文件为 `<img>`；别名 `svgFile` |
| `ore.loadSvg(path)` | `Promise<string>`，读取 SVG 源码 |
| `ore.inlineSvg(svg, {width, height, style})` | 直接内联 SVG 源码（**保留 HTML**） |

> `ore.svg` 的路径是 workspace 相对路径，例如 `figures/plot.svg`。先用 `save_svg` 保存，或 `fs_write` 写入。

### 挂载与局部更新

| API | 返回 | 说明 |
| --- | --- | --- |
| `ore.mount(html)` | `#app` 元素 | 替换 `#app` 内容，随后自动排版公式、上报高度；也接受 Lit 的 `html\`...\`` 模板（直接交给 Lit 渲染） |
| `ore.append(html)` | `#app` 元素 | 追加到 `#app` 末尾，同样支持 Lit 模板 |
| `ore.patch(target, html)` | `boolean` | 只替换目标节点内容；单参数形式 `ore.patch(html)` 作用于 `#app`；内容相同则跳过 |
| `ore.status(msg, kind?)` | — | 右下角状态条，kind 如 `ok/warn/error` |
| `ore.reportHeight()` | — | 手动上报高度（异步内容撑高后调用） |

> `ore.mount` 返回挂载后的 `#app` 元素。**DOM 查询必须放在 `mount` 之后**，否则目标节点还不存在。
> 传 Lit 模板不要自己 `String()`，直接 `ore.mount(html\`...\`)` 即可；也可以用 `<x-tag></x-tag>` + 组件定义。

```js
ore.mount(ore.card({ title: '示例', body: '<div id="clock">--</div>' }));
ore.patch('#clock', '12:00:01');   // 只动这个节点，不重建卡片
```

---

## 2. 响应式状态

```js
var s = ore.state({ sec: 0, mode: 'sec' });
```

| 成员 | 说明 |
| --- | --- |
| `s.values` | 当前全部值的只读引用 |
| `s.get(key?)` | 取单个值；不传返回全部 |
| `s.set(patch)` | 浅合并并通知订阅者；**只更新绑定的 DOM** |
| `s.bind(selOrEl, formatter?)` | 把结果写入 `textContent`。formatter 可以是 `fn(values)` 或字段名字符串；返回对象会按 JSON 字符串显示。立即执行一次，返回重绘函数 |
| `s.bindAttr(selOrEl, attr, formatter?)` | 绑定到属性（如 `value`、`disabled`） |
| `s.on(fn)` | 订阅 `fn(values, changed)`，返回取消函数 |
| `s.destroy()` | 清空所有订阅 |

```js
var t = ore.state({ sec: 0, mode: 'sec' });
t.bind('#clock-time', function (v) { return v.mode === 'sec' ? v.sec + 's' : v.sec * 1000 + 'ms'; });
t.set({ sec: 1 });  // #clock-time 立即变成 "1s"，其余 DOM 不动
```

> 这里**不要**再写 `document.getElementById(...).textContent = ...`。选择器在 `bind` 时解析，目标节点必须在调用前已挂载。

---

## 3. 表单双向绑定

```js
var form = ore.form({ name: '', level: 3 }).bind(document.getElementById('my-form'));
```

| 成员 | 说明 |
| --- | --- |
| `form.values` | 最新值对象 |
| `form.get(name)` / `form.set(patch)` | 读写；`set` 会同步回控件 |
| `form.bind(root)` | 监听 root 内的 input/change，自动取值；返回 form |
| `form.onChange(fn)` | `fn(values, changedName)` |
| `form.sync()` | 把 `values` 写回控件 |
| `form.unbind()` | 移除监听 |

取值规则：
- `type="number"` 或 `data-ore-number="1"` → Number
- 多个同名 checkbox，或带 `data-multi="1"` → 数组
- 单个 checkbox → Boolean
- radio / select / 其他 → 字符串

> 临时读单个值也可以 `ore.formValue(root, name, type)`，`type` 取 `'multi'` / `'rating'`。

---

## 4. 生命周期（必须处理定时器）

| API | 说明 |
| --- | --- |
| `ore.onDestroy(fn)` | 组件被关闭 / 卸载时执行；返回取消函数 |
| `ore.onVisible(fn)` | 折叠/展开、最小化/恢复时执行 `fn(visible)` |
| `ore.isVisible()` | 当前是否可见且未销毁 |
| `ore.destroy()` | 立即执行销毁回调（通常由宿主调用，不要手动重复） |

```js
var timer = null;
function start() { if (timer) return; timer = setInterval(tick, 1000); }
function stop() { clearInterval(timer); timer = null; }
start();
ore.onVisible(function (v) { v ? start() : stop(); });
ore.onDestroy(stop);   // 关掉悬浮窗后不再空转
```

> 悬浮窗“最小化”只是隐藏并暂停，**不会销毁**；点关闭才会触发 `onDestroy`。

---

## 5. 与 AI / 宿主的交互

| API | 说明 |
| --- | --- |
| `ore.on(action, fn)` | 注册按钮 / `data-ore-action` 的处理函数 |
| `ore.emit(action, payload)` | 把用户操作回传给 AI；`config({keepOpen:true})` 可阻止自动折叠 |
| `ore.config({keepOpen})` | 设置操作后是否保持展开 |
| `ore.requestAI(text)` | 等价于用户发一条消息，交给 AI 处理 |
| `ore.openLink(url)` | 在新标签页打开 http/https 链接（由宿主执行，绕过沙箱弹窗限制），返回 `Promise<{ok,url}>` |
| `ore.notify({title, body, onClick})` | 系统/宿主通知，点击可回调 |
| `ore.updateWidget(id?, patch)` | 从后台更新 widget 的 `data/html/js/title/status` |

```js
ore.on('save', function (payload) {
  ore.emit('save', { name: form.values.name });
});
```

---

## 6. 页面状态与操作

### `ore.pageInfo() → Promise<info>`

5 秒超时返回 `{}`。字段：

```js
{ conversationId, title, generating, messageCount, theme, agents: [{id,name,status,rounds}], windows: [{id,title}] }
```

### `ore.onPage(event, fn)` / `ore.offPage(event, fn)`

`onPage` 返回取消函数，别名 `hook`。回调签名 `fn(payload, eventName)`。

| 事件 | payload |
| --- | --- |
| `page:init` | 首次加载时的页面快照（同 `pageInfo`） |
| `conversation:change` | `{id, title}` |
| `generate` | `{generating}` |
| `message` | `{count, role}` |
| `theme:change` | `{theme}` |
| `agents:update` | `{agents:[{id,name,status,rounds}]}` |
| `windows:update` | `{windows:[{id,title}]}` |
| `*` | 监听全部，第二参数是事件名 |

### `ore.pageAction(action, payload) → Promise<{ok, ...}>`

别名 `ore.page`。默认 10 秒超时（`pickFile` 为 300 秒）。

| action | payload | 说明 |
| --- | --- | --- |
| `scrollBottom` | — | 滚到底部 |
| `setDraft` | `{text}` | 填入输入框（不发送） |
| `sendMessage` | `{text}` | 发送消息；生成中会失败 |
| `setTheme` | `{theme:'dark'\|'light'\|'toggle'}` | 切换主题 |
| `openSettings` / `openMemory` / `openSkill` | — | 打开对应弹窗 |
| `openEditor` | `{source?}` | 打开 LaTeX 编辑器；带 `source` 会进入分屏并填入源码 |
| `openWindow` | `{title, html, js, data?, float?}` | 新建悬浮窗（也可用 `ore.openWindow(...)`） |
| `openLink` | `{url}` | 新标签页打开链接（也可用 `ore.openLink(...)`） |
| `openFile` | `{path?, url?, content?, name?, mime?}` | 打开文件查看面板：文本 / Markdown / SVG / 图片直接查看，二进制提示下载。`path` 为 workspace 相对路径，`url` 为可访问地址，`content` 为内联文本 |
| `closeWindow` | `{id}` | 关闭悬浮窗 |
| `refresh` | — | 从服务端同步会话 |
| `getInfo` | — | 同 `pageInfo()` |
| `notify` | `{title, body, action?}` | 发通知（点击会回传 `__ore_notify_click`） |
| `updateWidget` | `{widgetId, data/html/js/title/status}` | 更新组件 |
| `clipboard.write` | `{text}` | 写剪贴板（也可 `ore.clipboard.write`） |
| `clipboard.read` | — | 读剪贴板 → `{text}` |
| `pickFile` | `{accept, multiple?}` | 选择并上传文件 → `{ok, files:[{id, path, absPath, workspacePath, name, size}], path, absPath}`；文件在 `workspace/upload`，1 小时后过期，但发送到对话或被产物卡片引用后不会被清理 |
| `requestAI` | `{text}` | 交给 AI |
| `widgetStore` | `{op:'get'\|'set'\|'remove'\|'keys', key, value, scope?}` | `ore.store` / `ore.sharedStore` 的底层实现，通常不用直接调 |

### `ore.windows`（窗口管理）

| API | 返回 | 说明 |
| --- | --- | --- |
| `ore.windows.open(opts)` | `Promise<{ok, widgetId, widget}>` | 新建悬浮窗，参数同 `ore.openWindow` / `openWindow` 页面操作 |
| `ore.windows.close(id?)` | `Promise<{ok}>` | 关闭指定悬浮窗；不传 id 关闭当前窗口 |
| `ore.windows.resize(id?, {w,h,x,y})` | `Promise<{ok, id, float}>` | 设置窗口尺寸/位置；不传 id 作用当前窗口，未指定项保持不变；尺寸下限 240×160。也支持 `resize(w, h)` 或 `resize({w,h})` 直接改当前窗口 |
| `ore.windows.list({all?})` | `Promise<Window[]>` | 返回本会话悬浮窗数组 `{id,title,status,placement,float,minimized}`；`all:true` 含已关闭窗口 |

```js
// 打开一个窗口并在 1 秒后放大它
var r = await ore.windows.open({ title: '面板', html: '<div>hello</div>', js: '' });
var ws = await ore.windows.list();
await ore.windows.resize(r.widgetId, { w: 520, h: 400, x: 40, y: 60 });
```

> `resize({w,h})` 不传 id 时**作用于调用它的当前窗口**，返回结果会带 `scope:'current'`、`windowId` 和 `note` 提示；要改别的窗口必须显式传 `id`。
> 失败时返回 `{ok:false, error}`，并在控制台打印警告；请检查返回值，不要假设一定成功。
> `resize` 只调整窗口外框，不改变 iframe 内部布局；内部内容高度变化仍用 `ore.reportHeight()`。

### widget 之间通信

| API | 说明 |
| --- | --- |
| `ore.postMessage(targetWidgetId, {action, payload})` | 发给另一个 widget / 扩展页面 |
| `ore.onMessage(fn)` | `fn({from, action, payload})`，返回取消函数 |
| `ore.onPush(fn)` | 后台任务 / 扩展主动推送时触发 `fn(data, widget)` |

```js
// 侧栏按钮控制时钟窗，不需要 AI 中转
ore.postMessage('widget_clock', { action: 'toggle', payload: null });
```

---

## 7. 主题

| API | 说明 |
| --- | --- |
| `ore.theme()` | 当前主题 `'dark' \| 'light'` |
| `ore.themeVar('--ore-text')` | 读取主题 CSS 变量计算值 |
| `ore.onPage('theme:change', fn)` | 订阅主题切换 |

常用变量：`--ore-bg` `--ore-panel` `--ore-panel-2` `--ore-text` `--ore-muted` `--ore-border` `--ore-primary` `--ore-primary-text` `--ore-success` `--ore-warning` `--ore-error`。

> 颜色优先用变量（如 `style="color:var(--ore-text)"`），不要写死，切主题才不会错。

---

## 8. 持久化（widget 私有 / 跨 widget 共享）

`ore.store` 与 `ore.sharedStore` 接口完全一致：

| API | 说明 |
| --- | --- |
| `ore.store.get(key, fallback?)` | `Promise<any>`，不存在返回 fallback / null（widget 私有） |
| `ore.store.set(key, value)` | `Promise<boolean>` |
| `ore.store.remove(key)` | `Promise<boolean>` |
| `ore.store.keys()` | `Promise<string[]>` |
| `ore.sharedStore.get/set/remove/keys` | 同上，但跨 widget、跨会话共享 |

```js
var mode = (await ore.store.get('mode')) || 'sec';
ore.on('mode', function (m) { ore.store.set('mode', m); });

// 文件浏览器与编辑器共享“最近目录”
await ore.sharedStore.set('file-browser:lastDir', 'notes');
var last = await ore.sharedStore.get('file-browser:lastDir', '.');
```

> 数据保存在浏览器 localStorage。`ore.store` 按「会话 + widgetId」隔离；`ore.sharedStore` 是全局命名空间，建议 key 自带前缀（如 `file-browser:lastDir`）避免冲突。刷新后仍在，清浏览器数据会丢。

---

## 8.5 全局日志

所有 widget、扩展、对话和模型共用一份服务端日志，适合跨组件调试或留交接信息。

| API | 说明 |
| --- | --- |
| `ore.log(message, {level?, source?, data?})` | 写入一条日志，返回 `Promise<entry>`；level 默认 `info`，source 默认 `widget:<id>` |
| `ore.log.write(...)` | 同 `ore.log(...)` |
| `ore.log.read({limit?, level?, source?, since?, order?})` | 读取日志数组，默认最新 50 条、倒序 |
| `ore.log.clear()` | 清空全部日志，返回 `Promise<boolean>` |

```js
await ore.log('开始同步', { level: 'info', source: 'sync', data: { files: 12 } });
var recent = await ore.log.read({ level: 'warn', limit: 20 });
```

> 日志持久化在服务端 `data/logs.jsonl`，最多保留 2000 条；不要写入密钥等敏感信息。

---

## 8.6 图表（Chart.js）

widget / 悬浮窗 / 扩展页面已内置 **Chart.js 4**（全局 `Chart`），无需 CDN 或 `importJS`。

| API | 说明 |
| --- | --- |
| `ore.Chart` | Chart.js 构造函数，等价于全局 `Chart` |
| `ore.chart(canvas, config)` | 在 `<canvas>` 或元素 id 上创建图表，返回 Chart 实例；默认 `responsive`、`maintainAspectRatio:false`，销毁时自动清理 |
| `ore.chart.destroy(chart)` | 手动销毁图表 |
| `ore.supports('chart')` | 是否可用 |

```html
<div style="position:relative;height:320px"><canvas id="sales"></canvas></div>
<script>
  ore.chart('sales', {
    type: 'bar',
    data: {
      labels: ['1月', '2月', '3月'],
      datasets: [{ label: '销售额', data: [12, 18, 9] }]
    }
  });
</script>
```

> 需要按主题设置文字/网格颜色时，读取 `ore.themeVar('--ore-text')` 与 `ore.themeVar('--ore-border')` 写进 `options`。

---

## 8.7 服务端画布（@napi-rs/canvas）

在服务端用 `@napi-rs/canvas` 绘制位图，默认字体为内置 Minecraft。画布以操作序列持久化，可先建空画布再反复追加。

| API | 说明 |
| --- | --- |
| `ore.canvas.create({width,height,background})` | 新建画布，返回 `{ canvas: {id,width,height,...} }` |
| `ore.canvas.draw(id, ops)` | 追加绘制；`ops` 为操作数组或单个操作，返回更新后的画布 |
| `ore.canvas.get(id)` | 查询画布信息 |
| `ore.canvas.list()` | 列出所有画布 |
| `ore.canvas.remove(id)` | 删除画布 |
| `ore.canvas.imageUrl(id, version?)` | PNG 地址，可直接作为 `<img src>`；`version` 用于刷新缓存 |

```js
const { canvas } = await ore.canvas.create({ width: 480, height: 240, background: '#111827' });
await ore.canvas.draw(canvas.id, [
  { op: 'rect', x: 24, y: 24, w: 180, h: 90, fill: '#374151', radius: 10 },
  { op: 'text', text: 'Hello', x: 48, y: 80, size: 32, color: '#ffffff' },
]);
img.src = ore.canvas.imageUrl(canvas.id, Date.now());
```

操作类型与工具一致：`rect`、`circle`、`line`、`text`、`path`、`image`、`background`、`clear`，详见 [canvas.md](canvas.md)。

对应 HTTP 接口：`POST /api/canvas`、`GET /api/canvas`、`GET /api/canvas/:id`、`POST /api/canvas/:id/draw`、`GET /api/canvas/:id/image`、`DELETE /api/canvas/:id`（已开放 CORS）。

---

## 9. 反馈与导出

| API | 说明 |
| --- | --- |
| `ore.toast(message, kind?)` | 轻提示，kind：`ok` / `warn` / `error`，2.6 秒消失 |
| `ore.confirm(message, {title, okText, cancelText})` | `Promise<boolean>`，自带遮罩弹窗 |
| `ore.notify({title, body, onClick})` | 系统通知（需宿主/浏览器授权） |
| `ore.download(filename, contentOrBlob, mime?)` | 触发下载，返回 boolean。实际由宿主页面执行，沙箱 iframe 内同样可用 |
| `ore.clipboard.write(text)` / `ore.clipboard.read()` | 剪贴板，返回 Promise |
| `ore.icon(name, {size, color, className})` | 返回 SVG 图标字符串 |

图标名：`clock copy check close play pause refresh download plus minus settings trash search sun moon chart arrowRight external alert info spark`。

```js
if (await ore.confirm('确定清空记录？')) {
  ore.download('stats.json', JSON.stringify(stats, null, 2), 'application/json');
  ore.toast('已导出', 'ok');
}
```

---

## 10. `ore.ui`（完整 oreui-web 组件库）

页面的悬浮窗 / 界面已加载 **oreui-web** 的 CSS 与 bundle，并做了与主界面一致的主题覆盖。`ore.ui` / `ore.oreui` 指向 `window.OreUI`（加载失败为 null）。

- 原生自定义元素直接写在 HTML 里：`<ore-button>` `<ore-card>` `<ore-textfield>` `<ore-switch>` `<ore-progress-bar>` 等。
- 需要精确控制时优先用本文档的 `ore.*` 组件函数（已统一风格）；`ore.ui` 适合更复杂的原生组件。
- 版本不支持时用 `ore.supports('oreui')` 判断。

---

## 10.5 JSZip（内置）

widget / 悬浮窗页面已内置 **JSZip**，**不需要** `ore.importJS` 或 CDN。全局 `JSZip` 与 `ore.JSZip` / `ore.jszip` 都指向同一个构造函数：

```js
var zip = new JSZip();
zip.file('readme.txt', 'hello');
zip.folder('docs').file('a.md', '# A');
var blob = await zip.generateAsync({ type: 'blob' });
ore.download('files.zip', blob);            // ore.download 支持 Blob
```

读取 zip：

```js
var zip2 = await JSZip.loadAsync(fileOrArrayBuffer);
var text = await zip2.file('readme.txt').async('string');
```

> 用 `ore.supports('jszip')` 判断是否可用（正常情况下恒为 true）。

---

## 11. 版本与特性检测

| API | 说明 |
| --- | --- |
| `ore.version` | 运行时版本，如 `'1.4.0'` |
| `ore.features` | 特性对象 |
| `ore.supports(name)` | `boolean`，如 `supports('state')` `supports('store')` `supports('oreui')` |
| `ore.array(v)` | `Array.isArray(v) ? v : []`，防止 `.map` 抛错 |
| `ore.esc(v)` | HTML 转义，返回安全字符串 |

> 注意：`ore.widget` / `ore.data` **不存在**。渲染函数参数里直接取 `widget` / `data`。

---

## 12. 调试

| API | 说明 |
| --- | --- |
| `ore.console.log/info/warn/error(...)` | 记录日志并转发宿主 |
| `ore.debug(true)` / `ore.debug(false)` | 显示 / 关闭页面内调试面板（最近 200 条） |

未捕获异常与 Promise rejection 会自动带堆栈回传给模型；网络/宿主错误也会显示在界面错误卡片中。

---

## 13. 最佳实践与反模式

**该做**

1. 先 `mount` 一次完整结构，之后用 `state.bind` 或 `patch` 做局部更新。
2. 所有 `setInterval/setTimeout/ResizeObserver` 都在 `onDestroy` 里清理；需要时用 `onVisible` 暂停。
3. `data` 字段一律兜底：`ore.array(data.items)`、`Number(x) || 0`、`String(x ?? '')`。
4. 异步内容撑高页面后调用 `ore.reportHeight()`（`patch` / `mount` 已自动调用）。
5. 颜色用 `var(--ore-*)`，布局用 `ore.row/col`，控件用 `ore.button/input/...`。
6. 发送操作前用 `ore.confirm` 二次确认；结果用 `ore.toast` 反馈。

**别做**

| 反模式 | 后果 | 正确做法 |
| --- | --- | --- |
| `document.getElementById(x).textContent = ...` 每秒改 | 绕过状态与高度上报，易错 | `ore.state().bind()` |
| 定时轮询里 `ore.mount(...)` 整块重绘 | 闪烁、丢焦点、脚本重复绑定 | `ore.patch()` |
| `setInterval` 不清理 | 关闭后仍跑，耗电/泄漏 | `ore.onDestroy(clearInterval)` |
| 对 `data.items` 直接 `.map` | 字段缺失直接报错 | `ore.array(data.items)` |
| `title('x')` 不写 `ore.` | 命中 `window.title` | 始终 `ore.title('x')` |
| 臆造 API（如 `ore.grid`） | 返回空字符串并告警 | 只使用本文档列出的 API |
| 悬浮窗里自己实现拖动 | 与平台拖动冲突 | 平台已处理；内部元素用 `ore.drag` |

---

## 14. 常见配方

### 时钟（状态 + 暂停 + 记忆）

```js
function render({ ore, data }) {
  ore.mount(ore.card({ title: '时钟', body: '<div id="time" style="font-size:28px"></div>' }));
  var s = ore.state({ mode: 'sec', t: new Date() });
  s.bind('#time', function (v) {
    return v.mode === 'sec' ? v.t.toLocaleTimeString() : v.t.toISOString().slice(11, 23);
  });
  var timer = setInterval(function () { s.set({ t: new Date() }); }, 1000);
  ore.onVisible(function (v) {
    clearInterval(timer);
    if (v) timer = setInterval(function () { s.set({ t: new Date() }); }, 1000);
  });
  ore.onDestroy(function () { clearInterval(timer); });
  ore.store.get('mode').then(function (m) { if (m) s.set({ mode: m }); });
}
```

### 进度条（局部更新）

```js
ore.mount(ore.card({ title: '处理中', body: '<div id="pct">0%</div><div id="bar" style="height:8px;background:var(--ore-border);border-radius:4px"><div id="fill" style="height:100%;width:0;background:var(--ore-primary)"></div></div>' }));
function setPct(p) {
  ore.patch('#pct', Math.round(p) + '%');
  document.getElementById('fill').style.width = p + '%';
}
```

### 表单 + 确认 + 导出

```js
function render({ ore }) {
  var form = ore.form({ name: '', level: 3 });
  ore.mount(ore.card({
    title: '导出设置',
    body: '<div id="f">' +
      ore.input({ name: 'name', placeholder: '文件名' }) +
      ore.select({ name: 'level', options: [1, 2, 3, 4, 5], value: 3 }) +
      '</div>' + ore.button({ label: '导出', action: 'export', color: 'primary' }),
  }));
  form.bind(document.getElementById('f'));
  ore.on('export', async function () {
    if (!form.values.name) { ore.toast('请填写文件名', 'warn'); return; }
    if (!(await ore.confirm('导出 ' + form.values.name + '.json？'))) return;
    ore.download(form.values.name + '.json', JSON.stringify(form.values, null, 2), 'application/json');
    ore.toast('已导出', 'ok');
  });
}
```

### 展示已有产物

```js
// 不需要手写卡片：直接让 AI 调用工具
show_artifact({ id: 'math_e5f6g7h8' })
```

---

## 15. 错误排查清单

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| 页面显示「界面脚本出错」 | JS 抛异常 | 看错误卡片堆栈；先修 `data` 兜底；用同一 `widget_id` 重新 `render_ui` |
| 界面空白但无报错 | `render` 没 `mount`，或返回了空字符串 | 确保 `ore.mount(...)` 或 `return html` |
| `ore.xxx is not a function` | 用了不存在的 API | 查本文档 / `ore.supports('xxx')` |
| 公式不显示 | 公式写在 `code/pre` 或被转义 | 用 `ore.katex` 或放进会保留 HTML 的 `body/cardBody` |
| 悬浮窗位置丢失 | 手动改了 DOM 位置 | 平台负责拖动与持久化，不要自己移动整窗 |
| 关闭后仍在跑 | 定时器未清理 | `ore.onDestroy` + `ore.onVisible` |

---

## 16. Tailwind 与本地 JS 导入（1.4+）

### Tailwind CSS（自动，无需配置）

widget / 悬浮窗 / 扩展页面里的 **Tailwind class 直接可用**：

```html
<div class="p-4 grid grid-cols-2 gap-2 bg-red-500 text-sm rounded-lg hover:shadow-md">
  <span class="font-bold truncate">标题</span>
</div>
```

- 平台自动扫描页面 HTML 与脚本字符串里的 class，只请求用到的 utilities（子集编译），不是整份 Tailwind。
- 支持 Tailwind v3 的变体（`md:` `hover:` `dark:`）、任意值（`w-[320px]`、`bg-[#123456]`）、`!` 重要标记等。
- 动态新增的 class 会被 `MutationObserver` 捕获并增量编译；也可以手动触发：

```js
await ore.tailwind();                 // 重新扫描当前 DOM
await ore.tailwind('mt-2 text-xs');   // 显式补充 class
```

- **不包含 preflight**（不会重置默认样式），与 oreui 组件共存；颜色/间距按 Tailwind 默认主题（`rem` 基于页面根字号）。
- 复杂组件仍建议优先使用 `ore.ui`，Tailwind 适合布局与细节微调。

**自检 class 是否生效时注意：**

- `getComputedStyle().color` 几乎永远非空，不能只看它判断 class 是否匹配；应在同一元素上**加 class 前后对比**计算样式，或扫描 `document.styleSheets` 的 CSSOM 规则。
- `block` 加在本来就有布局的 `div` 上、`space-y-2` 加在没有子元素的父级上，看起来“没变化”是正常的。
- 运行时动态拼接的 class 可能不在已编译子集里，先 `await ore.tailwind(cls)` 再判断。

### 导入本地 JS

先在 `workspace/` 里写好可复用脚本，再在 widget 中导入（路径相对 `workspace/`）：

```
workspace/libs/chart-helper.js
```

```js
// 经典脚本：执行后把 API 挂到 window
window.ChartHelper = {
  hello: () => 'hi from local js',
};
```

```js
// widget 的 js
await ore.importJS('libs/chart-helper.js');
console.log(window.ChartHelper.hello());
```

- `ore.importJS(path, { module: true })` 以 ES Module 方式导入（返回模块命名空间）；模块内部的相对 `import './x.js'` 不受支持，建议单文件模块或使用经典脚本挂 `window`。
- 也接受完整 `https://…` 地址。
- 同一路径只加载一次；加载失败会 reject。
- 用 `fs_write` / `fs_read` 管理 `workspace/` 里的脚本，路径支持 `workspace/xxx` 前缀。
- Node 侧（`node_run`、扩展入口）也能复用：见 `node_run.md` 与 `ext_write.md`。

---

## 16.5 读取 workspace 文件

widget / 悬浮窗里可直接读取 `workspace/` 下的文件，走宿主同源的 `/api/workspace/raw`，沙箱 iframe 内也能用：

```js
const text = await ore.readFile('notes/todo.md');                 // 默认按文本
const json = await ore.readJSON('data/config.json');              // 自动 JSON.parse
const buf  = await ore.readFile('assets/a.png', { as: 'arraybuffer' });
const blob = await ore.readFile('assets/a.png', { as: 'blob' });
const b64  = await ore.readFile('assets/a.png', { as: 'base64' });
const data = await ore.readFile('assets/a.png', { as: 'dataurl' });
```

| API | 说明 |
| --- | --- |
| `ore.readFile(path, { as? })` | 读取文件；`as` 取 `text`（默认）/ `json` / `arraybuffer` / `blob` / `base64` / `dataurl` |
| `ore.readText(path)` | 等价于 `{ as: 'text' }` |
| `ore.readJSON(path)` | 等价于 `{ as: 'json' }`，解析失败会 reject |
| `ore.loadSvg(path)` | 读取 SVG 源码（文本） |

- `path` 是 workspace 相对路径，也可传 `workspace/xxx`；也接受完整 `https://` 地址。
- 二进制用 `arraybuffer` / `blob` / `base64` / `dataurl`，不要按文本读。
- 读取失败（不存在、越界路径）会 reject，请 `try/catch`。

## 16.6 管理 workspace 文件（1.6+）

`ore.fs.*` 让 widget 具备完整的文件管理能力；所有路径都由宿主用 `safePath` 校验，**只能访问 `workspace/` 内部**，越界（`../`、绝对路径）会 reject。

| API | 返回 | 说明 |
| --- | --- | --- |
| `ore.fs.list(dir?, { recursive?, limit? })` | `Promise<{path, dirs, files, entries}>` | 列目录，不用再生成索引文件；`dirs/files` 已按类型分组，`entries` 为扁平数组。`Entry = {name, path, type:'file'\|'dir'\|'symlink', size, mtime}` |
| `ore.fs.read(path, options?)` | 同 `ore.readFile` | 别名 |
| `ore.fs.write(path, content, options?)` | `Promise<{path,size}>` | 写入文件，自动创建父目录；`options.encoding` 支持 `utf8`/`base64`，`append: true` 追加；也接受 `Blob`/`ArrayBuffer` |
| `ore.fs.delete(path, { recursive? })` | `Promise<{path,type}>` | 删除文件或目录；**删除目录必须显式传 `recursive: true`**（空目录也建议传）；别名 `ore.fs.remove` |
| `ore.fs.rename(from, to)` | `Promise<{from,to}>` | 重命名/移动 |
| `ore.fs.mkdir(path)` | `Promise<{path,created}>` | 创建目录（递归） |
| `ore.fs.url(path)` | `string` | 返回可直接用于 `<img src>` / `fetch` 的宿主 URL |

```js
const { dirs, files } = await ore.fs.list('notes');
files.forEach((f) => console.log(f.path, f.size));
await ore.fs.mkdir('notes/archive');
await ore.fs.rename('notes/a.md', 'notes/archive/a.md');
await ore.fs.write('notes/todo.md', '# TODO\n- 写综述\n');
await ore.fs.delete('notes/archive/a.md');

// 删除目录（包括空目录）必须显式 recursive
await ore.fs.delete('notes/archive', { recursive: true });

// 图片预览直接用宿主 URL，不必 readFile + createObjectURL
document.querySelector('#pic').src = ore.fs.url('figures/plot.png');
```

> 写入上限 8MB；不要在前端循环写入大量小文件，批量生成仍建议交给 `fs_write` / `node_run`。
> `ore.fs.list()` 默认只列一层；需要递归时传 `{recursive:true}`。`dirs` 只含目录，`files` 含普通文件与符号链接；仍可用 `entries` 拿扁平结果。
> **删除目录必须传 `{recursive:true}`**，即使目录为空；非空目录不带该参数会直接报错，避免误删。

## 16.7 数学库（mathjs / nerdamer）

widget、悬浮窗与扩展页面都已加载并挂到全局，无需 CDN 或 `importJS`：

| 全局 | 说明 |
| --- | --- |
| `math` / `mathjs` | mathjs UMD 实例，数值计算、矩阵、单位、表达式求值 |
| `ore.mathjs` / `ore.math` | 同上（推荐在 widget 里写 `ore.mathjs`） |
| `nerdamer` / `ore.nerdamer` | 符号运算：化简、展开、因式分解、求导、积分、解方程 |

```js
ore.mathjs.evaluate('sqrt(2) * sin(pi/4)');          // 数值
nerdamer('diff(x^2 + 3x, x)').toString();            // 符号求导
const r = nerdamer.solve('x^2 - 5x + 6 = 0', 'x');   // 解方程
```

> 可用 `ore.supports('mathjs')` / `ore.supports('nerdamer')` 检测。批量/重型符号计算仍优先用 `math_eval` / `math_symbolic` 工具。

### 导入 .math 模块

`ore.math.import(file, alias?)` 会加载 `workspace/` 内的 `.math` 文件，返回其 `export def` 组成的命名空间；函数调用返回 Promise（服务端计算）。不传 `alias` 时默认用文件名（去掉 `.math`）作为命名空间名。

```js
// 默认按文件名注册：ore.math.curves.g(2)
await ore.math.import('math/lib/curves.math');

// 指定别名：ore.math.c.curvePoints(60)
const c = await ore.math.import('math/lib/curves.math', 'c');

const y = await c.g(2);                 // 5
const pts = await c.curvePoints(60);    // [[x, y], ...]
```

- 导入后可用 `ore.math.<文件名或别名>.<函数名>(...)`，也可直接使用 `import` 返回的对象。
- 只允许 `workspace/` 内的 `.math` 文件；导入模块中的相对 `import` 以该文件目录为基准。
- 非 `.math` 参数会回退到 mathjs 原生 `ore.math.import(...)`，不影响原有用法；可用 `ore.supports('mathImport')` 检测。

---

## 17. Lit（1.5+）

复杂交互界面（时钟、仪表盘、多字段表单、列表增删、可复用组件）用 Lit；一次性静态输出继续直接拼 HTML。**完整用法见 [lit.md](lit.md)**。

| 能力 | 用法 |
| --- | --- |
| 检查是否可用 | `ore.supports('lit')` |
| 拿到运行时 | `ore.lit`（等价 `window.Lit`）：`html` `css` `LitElement` `OreElement` 及指令 |
| light DOM 基类 | `class X extends ore.lit.OreElement`（渲染到 light DOM，Tailwind 生效） |
| Ore UI 组件 | `ore.lit.OreButton` / `ore.lit.OreTextfield` …，完整表 `ore.lit.oreui` / `ore.lit.ui` |
| 指令 | `repeat` `classMap` `styleMap` `when` `choose` `guard` `cache` `live` `keyed` |

```js
const { html, OreElement } = ore.lit;

class Clock extends OreElement {
  static properties = { time: { type: String } };
  constructor() { super(); this.time = '--:--:--'; }
  connectedCallback() {
    super.connectedCallback();
    this.timer = setInterval(() => { this.time = new Date().toLocaleTimeString('zh-CN'); }, 1000);
  }
  disconnectedCallback() { clearInterval(this.timer); super.disconnectedCallback(); }
  render() { return html`<div class="p-4 text-3xl font-mono">${this.time}</div>`; }
}

if (!customElements.get('x-clock')) customElements.define('x-clock', Clock);
```

- 无需 import / 构建；widget 文档已自动加载 `window.Lit`。
- 不用 Shadow DOM 才有 Tailwind：优先继承 `OreElement`。
- 修改属性触发更新；数组/对象要换新引用。
- 旧写法 `ore.mount` + `ore.state` 保留兼容（legacy），不必主动迁移；同一 DOM 子树不要混用。
- 本地组件模块用 `window.Lit`，经 `ore.importJS('components/x.js', { module: true })` 加载；注册前用 `customElements.get` 判重。
