# Lit：widget / 悬浮窗 / 扩展页面的 UI 框架

运行时版本 **1.5.0+**。Lit 3 已随 widget 文档一起加载，暴露为 `window.Lit`，widget 里也可以写 `ore.lit`。**不需要 import、不需要构建**。

> ⚠️ **必须继承 `ore.lit.OreElement`，不要直接用 `LitElement`。** `LitElement` 默认使用 Shadow DOM，Tailwind 的全局 class 全部失效；`OreElement` 是 light DOM 基类，样式才能正常生效。

> 决策规则（新代码默认）：
> - **复杂交互**（时钟、仪表盘、多字段表单、列表增删、局部刷新、可复用组件）→ 用 Lit。
> - **一次性静态输出**（一段说明、一个固定卡片）→ 继续直接 `ore.mount(html)` 或返回 HTML 字符串。
> - 旧写法（`ore.mount` + 手写 DOM / `ore.state`）保留兼容，标记为 legacy，不必主动迁移。
> - 同一个 DOM 子树不要同时用 Lit 和手动 DOM 改写。

---

## 1. 最小示例

```js
const { html, OreElement } = ore.lit;

class HelloCard extends OreElement {
  static properties = { name: { type: String } };
  constructor() {
    super();
    this.name = '世界';
  }
  render() {
    return html`
      <div class="p-4 rounded-lg border border-white/10">
        <h3 class="text-base font-bold">你好，${this.name}</h3>
        <ore-button variant="primary" @click=${() => this.name = 'Lit'}>点我</ore-button>
      </div>
    `;
  }
}

if (!customElements.get('x-hello')) customElements.define('x-hello', HelloCard);
```

HTML 里直接用：

```html
<x-hello name="LaTeX"></x-hello>
```

- 自定义元素名必须带连字符（`x-hello`）。
- 注册前用 `customElements.get(name)` 判重，避免重复渲染报错。
- `ore.mount('<x-hello></x-hello>')` 也可以；直接写在 `render_ui` 的 `html` 里更简单。

## 2. 样式：light DOM + Tailwind

`LitElement` 默认使用 Shadow DOM，**Tailwind 全局样式进不去**。本平台额外提供：

```js
const { OreElement } = ore.lit;   // 已覆盖 createRenderRoot()，渲染到 light DOM
```

- 推荐所有需要 Tailwind 的组件继承 `OreElement`。
- 如果必须用 Shadow DOM 做样式隔离，改用 `LitElement`，并在组件内用 `static styles = css` 自带样式，Tailwind class 将不生效。
- 直接用 `render(html`...`, container)` 渲染到 light DOM 也可以，但需要自己触发重新渲染；交互组件优先用 `OreElement`。

## 3. 模板语法

| 需求 | 写法 |
| --- | --- |
| 文本 | `${this.text}` |
| 属性 | `class=${...}` / `title=${...}` |
| DOM 属性（对象/数组） | `.items=${this.items}` |
| 布尔属性 | `?disabled=${this.busy}` |
| 事件 | `@click=${(e) => this.onClick(e)}` |
| 自定义事件 | `@ore-change=${this.handleChange}` |
| 条件 | `${this.open ? html`<div>...</div>` : ''}` 或 `when(this.open, () => html`...`)` |
| 列表 | `repeat(this.items, (it) => it.id, (it) => html`<li>${it.name}</li>`)` |
| class 条件拼接 | `classMap({ active: this.active, 'text-sm': true })` |
| 内联样式对象 | `styleMap({ width: this.pct + '%' })` |

指令从 `ore.lit` 直接取：

```js
const { html, repeat, classMap, styleMap, when, choose, guard, cache, live, keyed } = ore.lit;
```

列表务必用 `repeat(items, keyFn, templateFn)` 并给稳定 key，避免输入框/自定义元素状态错位。

## 4. 状态与更新

```js
class Counter extends ore.lit.OreElement {
  static properties = { count: { type: Number } };
  constructor() { super(); this.count = 0; }
  render() {
    return ore.lit.html`
      <button class="px-3 py-1 rounded bg-blue-600 text-white"
              @click=${() => { this.count += 1; }}>${this.count}</button>
    `;
  }
}
```

- 修改 `static properties` 里声明的字段会自动触发对应 DOM 更新。
- 修改数组/对象时**换新引用**（`this.items = [...this.items, x]`），Lit 才会更新。
- 不需要 `ore.state`；局部视图状态交给 Lit。宿主数据（会话、任务、窗口）仍通过 `ore.pageInfo()` / `ore.onPage`。

## 5. 生命周期与清理

| 需求 | 用 |
| --- | --- |
| 组件挂载 | `connectedCallback()`（记得 `super.connectedCallback()`） |
| 组件卸载 | `disconnectedCallback()`（清理 `setInterval` / 事件监听） |
| widget 折叠/展开 | `ore.onVisible(fn)` |
| widget 关闭 | `ore.onDestroy(fn)` |
| 首帧渲染后 | `firstUpdated()` |

```js
connectedCallback() {
  super.connectedCallback();
  this.timer = setInterval(() => { this.now = new Date(); }, 1000);
}
disconnectedCallback() {
  clearInterval(this.timer);
  super.disconnectedCallback();
}
```

## 6. 与宿主交互

在组件方法里照常使用 ore API：

```js
async refresh() {
  const info = await ore.pageInfo();
  this.generating = info.generating;
}

save() {
  ore.store.set('mode', this.mode);
  ore.emit('save', { mode: this.mode });
}

openDocs() {
  ore.openLink('https://lit.dev');
}
```

- 不要把 `ore.state` 和 Lit 的属性混在同一个节点上。
- 需要 AI 继续处理时用 `ore.requestAI(...)` 或 `ore.emit(...)`。

## 7. 复用本地组件（推荐）

先把组件写到 `workspace/components/clock.js`：

```js
// workspace/components/clock.js
const { html, OreElement } = window.Lit;

export class Clock extends OreElement {
  static properties = { mode: { type: String } };
  constructor() { super(); this.mode = 'sec'; this.time = ''; }
  connectedCallback() {
    super.connectedCallback();
    this.tick = setInterval(() => {
      const d = new Date();
      this.time = this.mode === 'min'
        ? d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
        : d.toLocaleTimeString('zh-CN');
    }, 1000);
  }
  disconnectedCallback() { clearInterval(this.tick); super.disconnectedCallback(); }
  render() {
    return html`<div class="p-4 text-2xl font-mono tabular-nums">${this.time}</div>`;
  }
}

if (!customElements.get('x-clock')) customElements.define('x-clock', Clock);
```

widget 里：

```js
await ore.importJS('components/clock.js', { module: true });
ore.mount('<x-clock mode="sec"></x-clock>');
```

- 本地模块用 `window.Lit`，不要写 `import { html } from 'lit'`（没有 import map）。
- 同一模块建议用 `customElements.get` 判重，避免 `importJS` 多次加载时报「已定义」。

## 8. 标准配方

### 时钟悬浮窗

```js
const { html, OreElement } = ore.lit;

class Clock extends OreElement {
  static properties = { mode: { type: String } };
  constructor() { super(); this.mode = 'sec'; this.time = '--:--:--'; }
  connectedCallback() {
    super.connectedCallback();
    this.timer = setInterval(() => this.tick(), 1000);
    this.tick();
  }
  disconnectedCallback() { clearInterval(this.timer); super.disconnectedCallback(); }
  tick() {
    const d = new Date();
    this.time = this.mode === 'min'
      ? d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
      : d.toLocaleTimeString('zh-CN');
  }
  render() {
    return html`
      <div class="flex flex-col items-center gap-3 p-5">
        <div class="text-4xl font-mono tabular-nums">${this.time}</div>
        <div class="flex gap-2">
          <ore-button variant=${this.mode === 'sec' ? 'primary' : 'default'}
                      @click=${() => { this.mode = 'sec'; }}>秒</ore-button>
          <ore-button variant=${this.mode === 'min' ? 'primary' : 'default'}
                      @click=${() => { this.mode = 'min'; }}>时分</ore-button>
        </div>
      </div>`;
  }
}

if (!customElements.get('x-clock')) customElements.define('x-clock', Clock);
ore.mount('<x-clock></x-clock>');
```

对应 `render_ui`：

```json
{"conversation_id":"...","title":"时钟","placement":"float",
 "float":{"x":120,"y":90,"w":300,"h":220},
 "html":"<x-clock></x-clock>",
 "js":"<上面的代码>"}
```

### 表单 + 列表

```js
const { html, OreElement, repeat } = ore.lit;

class Todo extends OreElement {
  static properties = { items: { type: Array }, text: { type: String } };
  constructor() { super(); this.items = []; this.text = ''; }
  add() {
    const t = this.text.trim();
    if (!t) return;
    this.items = [...this.items, { id: Date.now(), t }];
    this.text = '';
  }
  remove(id) { this.items = this.items.filter((x) => x.id !== id); }
  render() {
    return html`
      <div class="p-4 space-y-3">
        <div class="flex gap-2">
          <input class="flex-1 px-2 py-1 rounded bg-transparent border border-white/15"
                 .value=${this.text}
                 @input=${(e) => { this.text = e.target.value; }}
                 @keydown=${(e) => { if (e.key === 'Enter') this.add(); }} />
          <ore-button variant="primary" @click=${() => this.add()}>添加</ore-button>
        </div>
        <ul class="space-y-1">
          ${repeat(this.items, (x) => x.id, (x) => html`
            <li class="flex items-center justify-between gap-2 text-sm">
              <span>${x.t}</span>
              <button class="text-xs opacity-70 hover:opacity-100"
                      @click=${() => this.remove(x.id)}>删除</button>
            </li>`)}
        </ul>
      </div>`;
  }
}
```

### 仪表盘

用 `styleMap` 控制宽度，`classMap` 控制状态色：

```js
render() {
  return html`
    <div class="p-4 space-y-3">
      ${this.rows.map((r) => html`
        <div>
          <div class="flex justify-between text-xs"><span>${r.label}</span><span>${r.value}%</span></div>
          <div class="h-2 rounded bg-white/10 overflow-hidden">
            <div class="h-full ${classMap({ 'bg-emerald-500': r.value > 80, 'bg-blue-500': r.value <= 80 })}"
                 style=${styleMap({ width: r.value + '%' })}></div>
          </div>
        </div>`)}
    </div>`;
}
```

## 9. 与 oreui-web 组件配合

运行时已把 Ore UI 组件直接挂到 `ore.lit`，默认优先用 `ore-*`：

```js
const { OreButton, OreTextfield, OreSwitch, oreui } = ore.lit;
```

- `ore.lit.OreXxx`：组件类，等价于 `oreui.OreXxx`。
- `ore.lit.oreui` / `ore.lit.ui`：完整组件表（bundle 已注册所有标签）。
- 模板里可直接写 `<ore-button>`、`<ore-textfield>`、`<ore-switch>` 等；原生 `<button>` / `<input>` 只在需要高度自定义时使用。

- 属性用 `.prop=${}`，事件用 `@event-name=${}`；`ore-button` 的点击可用 `@click`，`ore-textfield` 监听 `@input`（`e.target.value`）。
- 不要把 `<ore-button>` 放进每次全量重渲染的高频列表里；用 `repeat` 的稳定 key，Lit 只会更新变化部分。
- 复杂组件优先用 oreui 自带组件（`<ore-card>`、`<ore-textfield>`、`<ore-switch>`、`<ore-progress-bar>`），Lit 负责组合与状态。

## 10. 从旧写法迁移

| 旧写法 | 新写法 |
| --- | --- |
| `ore.mount(html)` + `document.getElementById` | `OreElement` 组件 + `render()` |
| `document.getElementById('x').textContent = ...` | 组件属性 + `${this.x}` |
| `ore.state({...}).bind(...)` | `static properties` |
| 手动 `addEventListener` | `@click=${...}` |
| 手动 `innerHTML` 拼列表 | `repeat(items, key, tpl)` |

迁移顺序：先把「有定时器 / 有多个可交互控件 / 有列表」的 widget 迁到 Lit；纯静态的保持不动。

## 11. 常见坑

1. **用了 `LitElement` 而不是 `OreElement`，Tailwind 失效**：Shadow DOM 隔离了全局样式。改用 `OreElement` 或自带 `static styles`。
2. **忘记 `super.connectedCallback()` / `super.disconnectedCallback()`**：生命周期不完整。
3. **直接 `this.items.push(x)`**：Lit 不感知；换新数组。
4. **事件里丢失 `this`**：模板里用箭头函数，或 `@click=${this.add.bind(this)}`。
5. **重复注册自定义元素**：`customElements.define` 前判 `customElements.get(name)`。
6. **把 Lit 和 `ore.state` 用在同一个 DOM 子树**：更新会互相覆盖。
7. **本地模块里 `import { html } from 'lit'`**：没有 import map，会失败；用 `window.Lit`。
