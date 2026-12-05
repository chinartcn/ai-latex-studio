/* 运行在 sandbox iframe 内的 Ore UI 运行环境。
   由后端在生成 widget 文档时内联到 <script> 中；不使用 import/export。 */
(function () {
  'use strict';

  var W = window.__ORE__ || {};
  var widget = W.widget || {};
  var data = W.data || {};
  var handlers = {};
  var pageHandlers = {};
  var pageSeq = 0;
  var app = document.getElementById('app');
  var keepOpen = Boolean(window.ORE_KEEP_OPEN);

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  // 自动渲染 HTML 中的 $...$、$$...$$、\(...\)、\[...\]
  function autoMath(root) {
    if (!window.renderMathInElement) return;
    try {
      window.renderMathInElement(root || app, {
        throwOnError: false,
        delimiters: [
          { left: '$$', right: '$$', display: true },
          { left: '\\[', right: '\\]', display: true },
          { left: '\\(', right: '\\)', display: false },
          { left: '$', right: '$', display: false },
        ],
        ignoredTags: ['script', 'noscript', 'style', 'textarea', 'pre', 'code', 'option'],
      });
    } catch (e) { /* ignore */ }
  }

  function reportHeight() {
    var h = Math.max(
      document.body.scrollHeight,
      document.documentElement.scrollHeight,
      80
    );
    parent.postMessage({ __ore_widget: true, widgetId: widget.id, type: 'resize', height: h }, '*');
  }

  var ore = {
    esc: esc,
    widget: widget,
    data: data,

    button: function (o) {
      o = o || {};
      return '<button type="button" class="ore-btn' +
        (o.color ? ' ore-' + esc(o.color) : '') +
        (o.block ? ' ore-block' : '') +
        '" data-ore-action="' + esc(o.action || '') +
        '" data-ore-payload="' + esc(JSON.stringify(o.payload == null ? null : o.payload)) +
        '">' + esc(o.label || '按钮') + '</button>';
    },

    input: function (o) {
      o = o || {};
      return '<input class="ore-input" type="' + esc(o.type || 'text') +
        '" name="' + esc(o.name || '') +
        '" placeholder="' + esc(o.placeholder || '') +
        '" value="' + esc(o.value == null ? '' : o.value) + '" />';
    },

    textarea: function (o) {
      o = o || {};
      return '<textarea class="ore-input ore-textarea" name="' + esc(o.name || '') +
        '" placeholder="' + esc(o.placeholder || '') + '">' + esc(o.value || '') + '</textarea>';
    },

    checkbox: function (o) {
      o = o || {};
      return '<label class="ore-choice"><input type="checkbox" name="' + esc(o.name || '') +
        '" value="' + esc(o.value == null ? '1' : o.value) + '"' +
        (o.checked ? ' checked' : '') + ' /> <span>' + esc(o.label || '') + '</span></label>';
    },

    radio: function (o) {
      o = o || {};
      return '<label class="ore-choice"><input type="radio" name="' + esc(o.name || '') +
        '" value="' + esc(o.value == null ? '' : o.value) + '"' +
        (o.checked ? ' checked' : '') + ' /> <span>' + esc(o.label || '') + '</span></label>';
    },

    rating: function (o) {
      o = o || {};
      var max = Math.max(2, Math.min(10, Number(o.max) || 5));
      var name = esc(o.name || 'rating');
      var html = '<div class="ore-rating">';
      for (var i = 1; i <= max; i += 1) {
        html += '<label class="ore-star"><input type="radio" name="' + name + '" value="' + i + '"' +
          (Number(o.value) === i ? ' checked' : '') + ' /><span>★</span></label>';
      }
      html += '</div>';
      return html;
    },

    tag: function (text, variant) {
      return '<span class="ore-tag' + (variant ? ' ore-tag-' + esc(variant) : '') + '">' + esc(text) + '</span>';
    },

    card: function (o) {
      o = o || {};
      return '<div class="ore-card">' +
        (o.title ? '<h2>' + esc(o.title) + '</h2>' : '') +
        (o.desc ? '<p class="ore-muted">' + esc(o.desc) + '</p>' : '') +
        (o.body || '') +
        (o.footer ? '<div class="ore-footer">' + o.footer + '</div>' : '') +
        '</div>';
    },

    // 卡片正文容器（保留 HTML，可用于 KaTeX / 自定义排版）
    cardBody: function (html) {
      return '<div class="ore-card-body">' + String(html == null ? '' : html) + '</div>';
    },

    // 用 KaTeX 渲染公式，返回 HTML 字符串
    katex: function (tex, options) {
      var o = options || {};
      var source = String(tex == null ? '' : tex);
      try {
        if (window.katex && typeof window.katex.renderToString === 'function') {
          return window.katex.renderToString(source, {
            throwOnError: false,
            displayMode: Boolean(o.displayMode || o.display),
            output: o.output || 'htmlAndMathml',
          });
        }
      } catch (e) { /* fall through */ }
      return '<code class="ore-math-fallback">' + esc(source) + '</code>';
    },

    divider: function () { return '<hr class="ore-divider" />'; },

    title: function (text, sub) {
      return '<h2>' + esc(text) + '</h2>' + (sub ? '<p class="ore-muted">' + esc(sub) + '</p>' : '');
    },

    muted: function (text) { return '<p class="ore-muted">' + esc(text) + '</p>'; },

    text: function (content) { return '<p class="ore-text">' + esc(content) + '</p>'; },

    heading: function (text, level) {
      var lv = Math.min(6, Math.max(1, Number(level) || 2));
      return '<h' + lv + '>' + esc(text) + '</h' + lv + '>';
    },

    label: function (text) { return '<div class="ore-label">' + esc(text) + '</div>'; },

    select: function (o) {
      o = o || {};
      var opts = Array.isArray(o.options) ? o.options : [];
      var html = '<select class="ore-input" name="' + esc(o.name || '') + '">';
      if (o.placeholder) html += '<option value="">' + esc(o.placeholder) + '</option>';
      opts.forEach(function (it) {
        var value = it && typeof it === 'object' ? it.value : it;
        var label = it && typeof it === 'object' ? (it.label == null ? it.value : it.label) : it;
        html += '<option value="' + esc(value == null ? '' : value) + '"' +
          (String(o.value) === String(value) ? ' selected' : '') + '>' + esc(label) + '</option>';
      });
      return html + '</select>';
    },

    space: function (h) {
      return '<div style="height:' + Math.max(0, Math.min(200, Number(h) || 8)) + 'px"></div>';
    },

    row: function (html) { return '<div class="ore-row">' + String(html || '') + '</div>'; },

    col: function (html) { return '<div class="ore-col">' + String(html || '') + '</div>'; },

    list: function (items) {
      var arr = Array.isArray(items) ? items : [];
      return '<ul class="ore-list">' + arr.map(function (it) {
        return '<li>' + esc(typeof it === 'object' && it ? (it.text == null ? '' : it.text) : it) + '</li>';
      }).join('') + '</ul>';
    },

    mount: function (html) {
      app.innerHTML = String(html || '');
      autoMath(app);
      reportHeight();
    },

    append: function (html) {
      app.insertAdjacentHTML('beforeend', String(html || ''));
      autoMath(app);
      reportHeight();
    },

    // 按 workspace 路径内嵌 SVG；path 例如 figures/plot.svg
    svg: function (file, options) {
      var o = options || {};
      var src = '/api/workspace/svg?path=' + encodeURIComponent(String(file || ''));
      var attrs = '';
      if (o.width != null) attrs += ' width="' + esc(o.width) + '"';
      if (o.height != null) attrs += ' height="' + esc(o.height) + '"';
      if (o.style) attrs += ' style="' + esc(o.style) + '"';
      return '<img class="ore-svg' + (o.className ? ' ' + esc(o.className) : '') +
        '" src="' + esc(src) + '" alt="' + esc(o.alt || file || 'SVG') + '"' + attrs + ' />';
    },

    // 读取 workspace 里的 SVG 源码（Promise），便于自己内联或修改
    loadSvg: function (file) {
      var src = '/api/workspace/svg?path=' + encodeURIComponent(String(file || ''));
      return fetch(src).then(function (r) {
        if (!r.ok) throw new Error('读取 SVG 失败：' + r.status);
        return r.text();
      });
    },

    // 直接内联一段 SVG 源码
    inlineSvg: function (svg, options) {
      var o = options || {};
      var style = o.style || '';
      if (o.width != null) style += ';width:' + o.width + (typeof o.width === 'number' ? 'px' : '');
      if (o.height != null) style += ';height:' + o.height + (typeof o.height === 'number' ? 'px' : '');
      return '<div class="ore-svg-inline" style="' + esc(style.replace(/^;/, '')) + '">' +
        String(svg == null ? '' : svg) + '</div>';
    },

    on: function (action, fn) {
      handlers[action] = fn;
    },

    emit: function (action, payload) {
      parent.postMessage({
        __ore_widget: true,
        widgetId: widget.id,
        type: 'callback',
        action: String(action || ''),
        payload: payload == null ? null : payload,
        keepOpen: keepOpen || Boolean(window.ORE_KEEP_OPEN),
      }, '*');
    },

    // 操作后是否保持展开（默认 false：父页面会自动折叠）
    config: function (o) {
      o = o || {};
      if (o.keepOpen !== undefined) keepOpen = Boolean(o.keepOpen);
      parent.postMessage({
        __ore_widget: true,
        widgetId: widget.id,
        type: 'config',
        keepOpen: keepOpen,
      }, '*');
      return keepOpen;
    },

    // 读取当前页面/会话信息（标题、是否生成中、子 agent、悬浮窗等）
    pageInfo: function () {
      return new Promise(function (resolve) {
        var reqId = 'pi_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
        var done = false;
        function finish(info) {
          if (done) return;
          done = true;
          window.removeEventListener('message', onMessage);
          resolve(info == null ? {} : info);
        }
        function onMessage(e) {
          var d = e.data || {};
          if (d.__ore_page && d.id === reqId) finish(d.info);
        }
        window.addEventListener('message', onMessage);
        parent.postMessage({ __ore_widget: true, widgetId: widget.id, type: 'page_info', id: reqId }, '*');
        setTimeout(function () { finish(null); }, 5000);
      });
    },

    // 订阅页面事件：conversation:change / generate / message / theme:change / agents:update / windows:update，'*' 可监听全部
    onPage: function (event, fn) {
      var ev = String(event || '');
      if (!ev || typeof fn !== 'function') return function () {};
      if (!pageHandlers[ev]) pageHandlers[ev] = [];
      pageHandlers[ev].push(fn);
      return function () { ore.offPage(ev, fn); };
    },

    offPage: function (event, fn) {
      var list = pageHandlers[String(event || '')];
      if (!list) return;
      if (typeof fn !== 'function') { delete pageHandlers[String(event || '')]; return; }
      pageHandlers[String(event || '')] = list.filter(function (x) { return x !== fn; });
    },

    // 修改页面：scrollBottom / setDraft / sendMessage / setTheme / openSettings / openEditor / openMemory / closeWindow / refresh / getInfo
    pageAction: function (action, payload) {
      return new Promise(function (resolve) {
        var reqId = 'pa_' + (++pageSeq) + '_' + Date.now().toString(36);
        var done = false;
        function finish(res) {
          if (done) return;
          done = true;
          window.removeEventListener('message', onMessage);
          resolve(res || { ok: false, error: '无响应' });
        }
        function onMessage(e) {
          var d = e.data || {};
          if (d.__ore_page_result && d.id === reqId) finish(d.result);
        }
        window.addEventListener('message', onMessage);
        parent.postMessage({
          __ore_widget: true,
          widgetId: widget.id,
          type: 'page_action',
          id: reqId,
          action: String(action || ''),
          payload: payload == null ? null : payload,
        }, '*');
        setTimeout(function () { finish({ ok: false, error: '页面操作超时' }); }, 6000);
      });
    },

    formValue: function (root, name, type) {
      root = root || app;
      if (type === 'multi') {
        return Array.prototype.slice
          .call(root.querySelectorAll('input[name="' + name + '"]:checked'))
          .map(function (x) { return x.value; });
      }
      if (type === 'rating') {
        var r = root.querySelector('input[name="' + name + '"]:checked');
        return r ? Number(r.value) : null;
      }
      var checked = root.querySelector('input[name="' + name + '"]:checked');
      if (checked) return checked.value;
      var el = root.querySelector('[name="' + name + '"]');
      if (!el) return '';
      if (el.type === 'checkbox') return el.checked;
      return el.value;
    },

    status: function (msg, kind) {
      var el = document.getElementById('ore-status');
      if (!el) {
        el = document.createElement('div');
        el.id = 'ore-status';
        document.body.appendChild(el);
      }
      el.className = 'ore-status' + (kind ? ' is-' + kind : '');
      el.textContent = String(msg || '');
      reportHeight();
    },

    reportHeight: reportHeight,
  };

  // 常见别名，避免模型凭直觉写出 ore.paragraph / ore.h1 时直接报错
  ore.paragraph = ore.text;
  ore.math = ore.katex;
  ore.svgFile = ore.svg;
  ore.h1 = function (t) { return ore.heading(t, 1); };
  ore.h2 = function (t) { return ore.heading(t, 2); };
  ore.h3 = function (t) { return ore.heading(t, 3); };
  ore.br = function () { return ore.space(8); };
  ore.hook = ore.onPage;
  ore.page = ore.pageAction;
  // 常用兜底：避免 data 缺字段时 x.map 直接抛错
  ore.array = function (v) { return Array.isArray(v) ? v : []; };

  // 未知 API 不再抛 TypeError：记录警告并返回空字符串，让界面其余部分继续渲染
  var oreApi = new Proxy(ore, {
    get: function (target, prop) {
      if (prop in target) return target[prop];
      if (typeof prop === 'string') {
        console.warn('[ore] 未知 API：ore.' + prop + '（可用：text/heading/label/select/button/input/textarea/checkbox/radio/rating/tag/card/cardBody/katex/svg/loadSvg/inlineSvg/list/row/col/space/formValue/pageInfo/onPage/offPage/pageAction/mount/on/emit/status/config）');
      }
      return function () { return ''; };
    },
  });

  window.ore = oreApi;

  // 把常用 API 挂到全局，兼容模型漏写 ore. 的写法（例如 muted(...)）
  [
    'text', 'heading', 'label', 'select', 'button', 'input', 'textarea', 'checkbox',
    'radio', 'rating', 'tag', 'card', 'cardBody', 'katex', 'svg', 'loadSvg', 'inlineSvg',
    'list', 'row', 'col', 'space', 'formValue', 'pageInfo', 'onPage', 'offPage',
    'pageAction', 'mount', 'append', 'on', 'emit', 'config', 'muted', 'divider',
    'reportHeight', 'array', 'hook', 'page',
  ].forEach(function (key) {
    if (key in window) return;
    try { window[key] = oreApi[key]; } catch (e) { /* ignore */ }
  });

  // 所有带 data-ore-action 的元素点击后：优先交给注册的处理器，否则直接回传父页面
  document.addEventListener('click', function (ev) {
    var el = ev.target && ev.target.closest ? ev.target.closest('[data-ore-action]') : null;
    if (!el) return;
    ev.preventDefault();
    var action = el.getAttribute('data-ore-action');
    var payload = null;
    try { payload = JSON.parse(el.getAttribute('data-ore-payload') || 'null'); } catch (e) { /* ignore */ }
    if (handlers[action]) handlers[action](payload, el);
    else ore.emit(action, payload);
  });

  // 父页面可以随时下发主题
  window.addEventListener('message', function (e) {
    var d = e.data || {};
    if (d.__ore_page_event) {
      var ev = String(d.event || '');
      var list = (pageHandlers[ev] || []).concat(pageHandlers['*'] || []);
      list.forEach(function (fn) {
        try { fn(d.payload, ev); } catch (err) { console.warn('[ore] onPage 处理器出错：', err); }
      });
      return;
    }
    if (d.__ore_theme) {
      document.documentElement.setAttribute('data-theme', d.__ore_theme);
    }
    if (d.__ore_need_height) reportHeight();
  });

  // 初始布局可能尚未完成（或父页面监听器晚于首次上报），多补几次并按内容变化持续上报
  function watchHeight() {
    reportHeight();
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(reportHeight);
    setTimeout(reportHeight, 50);
    setTimeout(reportHeight, 250);
    if (typeof ResizeObserver === 'function') {
      try {
        var ro = new ResizeObserver(function () { reportHeight(); });
        ro.observe(document.body);
        if (app) ro.observe(app);
      } catch (e) { /* ignore */ }
    }
  }

  var reportedErrors = {};
  // 把脚本错误回传给父页面，由父页面转交给模型修复
  function reportError(err) {
    var msg = (err && err.message) || String(err);
    var stack = String((err && err.stack) || '');
    var key = msg + '|' + stack.slice(0, 200);
    if (reportedErrors[key]) return;
    reportedErrors[key] = true;
    try {
      parent.postMessage({
        __ore_widget: true,
        widgetId: widget.id,
        version: widget.version,
        type: 'error',
        message: msg,
        stack: stack.slice(0, 4000),
      }, '*');
    } catch (e) { /* ignore */ }
  }

  window.addEventListener('error', function (e) {
    reportError(e.error || new Error(e.message || '脚本错误'));
  });
  window.addEventListener('unhandledrejection', function (e) {
    var r = e.reason;
    reportError(r instanceof Error ? r : new Error(String(r || 'Promise 未处理异常')));
  });

  function boot() {
    try {
      autoMath(app);
      if (typeof window.render === 'function') {
        var ret = window.render({ ore: oreApi, data: data, widget: widget });
        if (typeof ret === 'string' && !app.innerHTML.trim()) ore.mount(ret);
      }
      autoMath(app);
      watchHeight();
    } catch (err) {
      reportError(err);
      var msg = (err && err.message) || String(err);
      app.innerHTML = '<div class="ore-card ore-error-card"><h2>界面脚本出错</h2>' +
        '<p class="ore-error">' + esc(msg) + '</p>' +
        '<p class="ore-muted">该错误已回传给模型。常见原因：data 缺少字段却直接调用 .map / .forEach，或漏写 ore. 前缀。请先用 Array.isArray(x) ? x : [] 兜底，再重新 render_ui 并传 widget_id 修复。</p>' +
        '<p class="ore-muted">可用 API：text、heading、label、select、button、input、textarea、checkbox、radio、rating、tag、card、cardBody、katex、svg、loadSvg、inlineSvg、list、row、col、space、formValue、pageInfo、onPage、offPage、pageAction、mount、on、emit、status、config</p>' +
        '<details><summary>错误详情</summary><pre class="ore-error">' + esc((err && err.stack) || msg) + '</pre></details></div>';
      reportHeight();
    }
  }

  parent.postMessage({ __ore_widget: true, widgetId: widget.id, type: 'ready' }, '*');
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
