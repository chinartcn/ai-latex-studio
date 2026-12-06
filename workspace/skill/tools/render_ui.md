# render_ui

在聊天页面里渲染一个可交互界面：模板问卷、待办，或自定义 HTML + JS。用户操作后通过回调交给 AI。

## 参数

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `title` | string | 是 | 界面标题 |
| `mode` | string | 是 | `blocking` 或 `nonblocking` |
| `template` | string | 否 | `survey` / `todo` / `custom`，默认 `custom` |
| `widget_id` | string | 否 | 已有组件 id（别名 `ui_id`），修改并重新渲染 |
| `placement` | string | 否 | `inline`（默认，内联在消息里）或 `float`（页面悬浮窗，可拖动、刷新后恢复） |
| `float` | object | 否 | `placement=float` 时的初始几何：`{x,y,w,h}`（像素），不填自动摆放 |
| `data` | object | 否 | 模板数据 |
| `html` | string | 否 | custom 的 HTML 片段（放入 `#app`） |
| `js` | string | 否 | custom 的 JS |
| `file` | string | 否 | 从 workspace 加载：`.html`→html，`.js`→js，`.json`→`{title,html,js,data,template,mode}` |
| `html_file` | string | 否 | 从 workspace 读取 HTML |
| `js_file` | string | 否 | 从 workspace 读取 JS |

`mode`：

- `blocking`：本轮暂停等待用户操作（最长 10 分钟），拿到 `action`/`payload` 后继续。
- `nonblocking`：界面常驻，用户操作作为回调在之后对话中送达。

`placement`：

- `inline`：默认，界面挂在当前这条助手消息里，随消息滚动。
- `float`：界面作为页面悬浮窗常驻，可拖动，刷新页面后由服务端恢复；用 `close_ui` 关闭，或再传 `placement:"inline"` 收回消息流。

## 页面悬浮窗

```json
{
  "title": "实时监控",
  "mode": "nonblocking",
  "placement": "float",
  "float": { "x": 240, "y": 120, "w": 380, "h": 320 },
  "js": "function render({ore}) {\n  ore.mount(ore.card({title:'会话信息', body:'<div id=\"info\">读取中…</div>'}));\n  ore.pageInfo().then(function (info) {\n    document.getElementById('info').textContent = JSON.stringify(info, null, 2);\n    ore.reportHeight();\n  });\n}"
}
```

## 模板数据

```json
// survey
{
  "title": "满意度调查",
  "description": "请选择",
  "questions": [
    {"label": "整体评价", "type": "rating", "max": 5},
    {"label": "最满意的部分", "type": "single", "options": ["速度", "界面", "稳定性"]},
    {"label": "还希望增加", "type": "multi", "options": ["导出", "主题", "快捷键"]},
    {"label": "补充建议", "type": "text"}
  ]
}
```

```json
// todo
{
  "title": "今日待办",
  "description": "勾选完成项",
  "items": [
    {"text": "写完报告", "done": false},
    {"text": "检查公式", "done": true}
  ]
}
```

## 自定义界面

```json
{
  "title": "颜色选择",
  "mode": "blocking",
  "template": "custom",
  "js": "function render({ore, data, widget}) {\n  ore.mount(ore.title('选一个颜色') + ore.button({label:'蓝色', action:'pick', payload:'blue'}) + ore.button({label:'绿色', action:'pick', payload:'green'}));\n  ore.on('pick', function (payload) { ore.emit('pick', payload); });\n}"
}
```

JS 结构：

```js
function render({ ore, data, widget }) {
  ore.mount(ore.title('标题') + ore.text('说明'));
  ore.on('action_name', (payload) => { ore.emit('action_name', payload); });
}
```

## 可用 ore API

- 文本：`title(text, sub)`、`heading(text, level)`、`text(content)`、`muted(text)`、`label(text)`、`tag(text, variant)`、`list(items)`、`space(h)`、`divider()`
- 表单：`button({label,action,payload,color,block})`、`input({name,type,placeholder,value})`、`textarea({name,placeholder,value})`、`checkbox({name,label,value,checked})`、`radio({name,label,value,checked})`、`rating({name,max,value})`、`select({name,options,value,placeholder})`
- 布局：`row(html)`、`col(html)`、`card({title,desc,body,footer})`、`cardBody(html)`
- 公式：`katex(tex, { displayMode })`（别名 `math`）；HTML 中的 `$...$`、`$$...$$` 自动用 KaTeX 渲染
- 图形：`svg(path, { width, height, alt })` 内嵌 workspace 里的 `.svg`；`loadSvg(path)` 读取 SVG 源码；`inlineSvg(svg, opts)` 直接内联 SVG
- 渲染：`mount(html)`、`append(html)`、`status(msg, kind)`
- 兜底：`array(v)`（返回 `Array.isArray(v) ? v : []`，防止 `data.xxx` 缺失时 `.map` 抛错）
- 交互：`on(action, fn)`、`emit(action, payload)`、`formValue(root, name, type)`
- 会话信息：`pageInfo()` 返回 Promise，包含 `conversationId`、`title`、`generating`、`messageCount`、`agents`、`windows`
- 页面钩子：`onPage(event, fn)` 订阅页面事件并返回取消函数（别名 `hook`）；`offPage(event, fn)` 取消订阅
- 页面修改：`pageAction(action, payload)` 返回 `Promise<{ok, ...}>`；别名 `page(action, payload)`
- 配置：`config({keepOpen:true})`

未知 API 会降级为空字符串并打印警告，不会中断渲染。

## 公式与 SVG

公式可以直接写在 HTML 文本里，运行环境会自动渲染：

```js
ore.mount(ore.card({
  title: '公式',
  body: ore.cardBody('质能方程：$E=mc^2$<br>$$\\int_0^1 x^2\\,dx=\\frac13$$'),
}));
```

也可以显式调用：

```js
ore.katex('\\frac{a}{b}', { displayMode: true });
```

内嵌 workspace 里的 SVG：

```js
ore.mount(ore.svg('figures/plot.svg', { height: 180, alt: '函数图' }));
```

保存 SVG 用 `save_svg({ id: 'math_xxx', path: 'figures/plot.svg' })`。需要拿到 SVG 源码时用 `ore.loadSvg('figures/plot.svg')`（返回 Promise）。

## 页面钩子 API

界面可以观察页面状态并修改页面。两者都跑在 sandbox iframe 里，通过 postMessage 与父页面通信。

### 订阅事件

```js
function render({ ore }) {
  ore.mount(ore.card({ title: '页面监听', body: '<div id="log"></div>' }));
  const off = ore.onPage('generate', (payload) => {
    document.getElementById('log').textContent = payload.generating ? '正在生成…' : '已结束';
  });
  // 组件卸载时如需取消：off();
}
```

可用事件：

| 事件 | payload |
| --- | --- |
| `page:init` | 界面首次加载时的页面快照 |
| `conversation:change` | `{id, title}` |
| `generate` | `{generating}` |
| `message` | `{count, role}`（最后一条消息的角色） |
| `theme:change` | `{theme}` |
| `agents:update` | `{agents:[{id,name,status,rounds}]}` |
| `windows:update` | `{windows:[{id,title}]}` |

`onPage('*', fn)` 可监听全部事件，回调第二个参数是事件名。

### 修改页面

```js
await ore.pageAction('setDraft', { text: '帮我推导 softmax 梯度' });
await ore.pageAction('sendMessage', { text: '继续' });
await ore.pageAction('setTheme', { theme: 'toggle' });
```

| action | payload | 说明 |
| --- | --- | --- |
| `scrollBottom` | — | 滚动到消息底部 |
| `setDraft` | `{text}` | 设置输入框内容 |
| `sendMessage` | `{text}` | 发送消息（生成中会返回失败） |
| `setTheme` | `{theme:'dark'\|'light'\|'toggle'}` | 切换主题 |
| `openSettings` / `openEditor` / `openMemory` / `openSkill` | — | 打开对应弹窗 |
| `closeWindow` | `{id}` | 关闭指定悬浮窗 |
| `refresh` | — | 从服务端同步会话状态 |
| `getInfo` | — | 返回与 `pageInfo()` 相同的快照 |

返回 `{ok:true, ...}` 或 `{ok:false, error}`。不要用 `sendMessage` 做自动循环，避免反复触发生成。

## 数据兜底与错误反馈（重要）

`data` 可能为空对象，或缺少你预期的字段。**不要直接对可能不存在的字段调用 `.map` / `.forEach`**，否则会报 `Cannot read properties of undefined (reading 'map')`。

```js
// 推荐写法
var items = ore.array(data.items);
items.map(function (it) { /* ... */ });

// 等价写法
var questions = Array.isArray(data.questions) ? data.questions : [];
```

- 数字字段用 `Number(x) || 默认值`，字符串用 `String(x == null ? '' : x)`。
- 只使用文档列出的 API，不要臆造组件名。
- 一律写 `ore.xxx(...)`。常用 API 也挂了全局同名函数作为兜底（如 `muted(...)`），但 `title` 与浏览器 `window.title` 冲突，必须写 `ore.title(...)`。
- 脚本出错时页面会显示错误，并**自动把错误回传给模型**（阻塞与非阻塞都会）。修复时用同一个 `widget_id` 调 `render_ui`，不要新建重复界面。

## 示例：从文件加载

先把文件写到 workspace：

```json
{"path": "ui/picker.html", "content": "<div id=\"app\"></div>"}
```

再渲染：

```json
{"title": "选择器", "mode": "blocking", "file": "ui/picker.html", "js_file": "ui/picker.js"}
```

## 返回

- 非阻塞：`界面已展示给用户（widget_id=...，版本 N）。...用户操作会作为回调在之后送达。`
- 阻塞且用户操作：`用户已在界面中操作：widget_id=...，action=...，payload=...。请根据结果继续。`
- 阻塞超时：`等待用户操作超时（10 分钟），组件仍在页面中，之后的操作会作为回调送达。`
- 修改不存在的组件：`未找到组件：...`

## 自动折叠与保持展开

- 用户操作后界面默认自动折叠。
- 需要保持展开：JS 中 `ore.config({keepOpen:true})`，或设置 `window.ORE_KEEP_OPEN = true`。

## 响应式状态与局部更新（1.2.0）

动态界面（时钟、进度条、仪表盘）不要直接摸 DOM 或整块重渲染，用响应式状态：

```js
var t = ore.state({ sec: 0, mode: 'sec' });
t.bind('#clock-time', function (s) { return s.mode === 'sec' ? s.sec + 's' : s.sec + 'ms'; });
setInterval(function () { t.set({ sec: s.sec + 1 }); }, 1000); // 只更新绑定的节点
ore.patch('#list', '<li>新的内容</li>'); // 只替换某段 HTML
```

## 生命周期（避免定时器泄漏）

```js
var timer = setInterval(tick, 1000);
ore.onDestroy(function () { clearInterval(timer); }); // 关闭 / 卡片卸载时
ore.onVisible(function (visible) { visible ? timer = setInterval(tick, 1000) : clearInterval(timer); }); // 折叠/展开、最小化/恢复
```

悬浮窗**拖动由平台统一处理**（拖动标题栏即可，位置会持久化）；widget 内部若需要自定义拖拽，用 `ore.drag(el, function ({dx,dy}) { ... })`。

## 主题 / 弹窗 / 表单 / 持久化

```js
ore.theme();                    // 'dark' | 'light'
ore.themeVar('--ore-text');     // 读取主题变量
await ore.confirm('确定删除？'); // → true/false
ore.toast('已保存', 'ok');       // ok | warn | error
var form = ore.form({ name: '', level: 3 }).bind(document.getElementById('my-form'));
form.values;                    // 随时读取最新值
await ore.store.set('mode', 'min');   // 按 widgetId 隔离，刷新后仍在
var mode = await ore.store.get('mode');
```

## 其他 API

- `ore.version` / `ore.supports('state')`：版本与特性检测，旧 widget 可据此降级。
- `ore.icon('clock', {size:18})`：内置图标（clock/copy/check/close/play/pause/download/refresh/plus/minus/settings/trash/search/sun/moon/chart/arrowRight/external/alert/info/spark）。
- `ore.download('data.csv', csv, 'text/csv')`：导出文件。
- `ore.clipboard.write(text)`：复制到剪贴板。
- `ore.console.log/warn/error(...)` + `ore.debug(true)`：在 widget 内显示调试面板并转发日志。
- `ore.ui`：完整 oreui-web 组件库（`<ore-button>`、`<ore-card>`、`<ore-textfield>`、`<ore-switch>`、`<ore-progress-bar>`…），样式已与主界面统一。

## 展示产物卡片

生成图形后想主动展示给用户，调用 `show_artifact({ id: 'math_xxx' })`（可加 `float:true` 用悬浮窗）。卡片带预览、点击放大、下载、复制源码、发送到编辑器。

## 注意

- 每次渲染返回 `widget_id`；修改已有界面时传 `widget_id`，会生成新版本。
- 用 `list_ui` 查看本会话已有组件。
- 文件只能读 workspace 内相对路径，大小上限 256KB。
- `html` 中的 `<script>` 会延迟到运行环境之后执行；更推荐把逻辑写在 `js` 里。
- 不要依赖未列出的组件名；只用上面的 API。
