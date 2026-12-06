/* 运行在 sandbox iframe 内的 Ore UI 运行环境。
   由后端在生成 widget 文档时内联到 <script> 中；不使用 import/export。 */
(function () {
  'use strict';

  var W = window.__ORE__ || {};
  var widget = W.widget || {};
  var data = W.data || {};
  var handlers = {};
  var pageHandlers = {};
  var msgHandlers = [];
  var pushHandlers = [];
  var notifyHandlers = {};
  var pageSeq = 0;
  var app = document.getElementById('app');
  var keepOpen = Boolean(window.ORE_KEEP_OPEN);

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function bytesToBase64(buf) {
    var bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    var bin = '';
    var step = 0x8000;
    for (var i = 0; i < bytes.length; i += step) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + step));
    }
    return btoa(bin);
  }

  function fsRequest(method, url, body) {
    return fetch(url, {
      method: method,
      cache: 'no-store',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok) throw new Error((j && j.error) || ('请求失败：' + r.status));
        return j;
      });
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

    // 表格：ore.table({columns, rows, caption?, striped?, compact?, empty?})
    // 也支持 ore.table(['列A','列B'], [['a',1], ['b',2]])
    table: function (options, rowsMaybe) {
      var o = Array.isArray(options) ? { columns: options, rows: rowsMaybe || [] } : (options || {});
      var cols = Array.isArray(o.columns) ? o.columns : [];
      var rows = Array.isArray(o.rows) ? o.rows : [];
      var normCol = function (c, i) {
        return typeof c === 'string' ? { label: c, key: i } : (c || {});
      };
      var cellStyle = function (col) {
        var s = [];
        if (col.align) s.push('text-align:' + esc(col.align));
        if (col.width != null) s.push('width:' + esc(typeof col.width === 'number' ? col.width + 'px' : col.width));
        return s.length ? ' style="' + s.join(';') + '"' : '';
      };
      var head = cols.length ? '<thead><tr>' + cols.map(function (c) {
        var col = normCol(c);
        return '<th' + cellStyle(col) + '>' + esc(col.label == null ? '' : col.label) + '</th>';
      }).join('') + '</tr></thead>' : '';
      var body = rows.map(function (row, ri) {
        var tds = cols.map(function (c, ci) {
          var col = normCol(c, ci);
          var val;
          if (Array.isArray(row)) val = row[ci];
          else if (row && typeof row === 'object') val = row[col.key != null ? col.key : (col.label != null ? col.label : ci)];
          var content = typeof col.render === 'function' ? col.render(val, row, ri) : val;
          var cell = col.html ? String(content == null ? '' : content) : esc(content);
          return '<td' + cellStyle(col) + '>' + (cell === '' ? '&nbsp;' : cell) + '</td>';
        }).join('');
        return '<tr>' + tds + '</tr>';
      }).join('');
      var bodyHtml = (!rows.length && o.empty)
        ? '<tbody><tr><td class="ore-table-empty" colspan="' + Math.max(1, cols.length) + '">' + esc(o.empty) + '</td></tr></tbody>'
        : '<tbody>' + body + '</tbody>';
      var cls = 'ore-table' + (o.striped ? ' is-striped' : '') + (o.compact ? ' is-compact' : '');
      return '<div class="ore-table-wrap">' +
        (o.caption ? '<div class="ore-table-caption">' + esc(o.caption) + '</div>' : '') +
        '<table class="' + cls + '">' + head + bodyHtml + '</table></div>';
    },

    mount: function (html) {
      // 兼容 Lit 的 TemplateResult：直接交给 Lit 渲染到 #app，而不是变成 [object Object]
      if (html && typeof html === 'object' && (html._$litType$ != null || (html.strings && html.values))) {
        if (window.Lit && typeof window.Lit.render === 'function') {
          window.Lit.render(html, app);
          autoMath(app);
          reportHeight();
          return app;
        }
        app.textContent = 'ore.mount 收到 Lit 模板，但 Lit 未加载；请改传 HTML 字符串。';
        return app;
      }
      app.innerHTML = String(html || '');
      autoMath(app);
      reportHeight();
      return app;
    },

    append: function (html) {
      if (html && typeof html === 'object' && (html._$litType$ != null || (html.strings && html.values))) {
        if (window.Lit && typeof window.Lit.render === 'function') {
          var tmp = document.createElement('div');
          window.Lit.render(html, tmp);
          while (tmp.firstChild) app.appendChild(tmp.firstChild);
          autoMath(app);
          reportHeight();
          return app;
        }
      }
      app.insertAdjacentHTML('beforeend', String(html || ''));
      autoMath(app);
      reportHeight();
      return app;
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

    // 读取 workspace 里的文件（Promise）。as: text(默认) / json / arraybuffer / blob / base64 / dataurl
    readFile: function (file, options) {
      var rel = String(file || '').trim();
      if (!rel) return Promise.reject(new Error('readFile 需要 workspace 文件路径'));
      var o = options || {};
      var as = String(o.as || o.encoding || 'text').toLowerCase();
      var url = /^https?:\/\//i.test(rel) ? rel : '/api/workspace/raw?path=' + encodeURIComponent(rel);
      return fetch(url, { cache: o.cache === true ? 'default' : 'no-store' }).then(function (r) {
        if (!r.ok) throw new Error('读取文件失败：' + r.status + '（' + rel + '）');
        if (as === 'json') {
          return r.text().then(function (t) {
            try { return JSON.parse(t); } catch (e) { throw new Error('JSON 解析失败：' + e.message); }
          });
        }
        if (as === 'arraybuffer' || as === 'binary' || as === 'buffer') return r.arrayBuffer();
        if (as === 'blob') return r.blob();
        if (as === 'base64' || as === 'dataurl' || as === 'data-url') {
          return r.arrayBuffer().then(function (buf) {
            var b64 = bytesToBase64(buf);
            return as === 'dataurl' || as === 'data-url'
              ? 'data:' + (r.headers.get('content-type') || 'application/octet-stream') + ';base64,' + b64
              : b64;
          });
        }
        return r.text();
      });
    },
    readText: function (file, options) {
      var o = options || {};
      return ore.readFile(file, { as: o.as || 'text', cache: o.cache });
    },
    readJSON: function (file, options) { return ore.readFile(file, { as: 'json', cache: (options || {}).cache }); },

    // workspace 文件管理（宿主侧 safePath 校验，只能访问 workspace/ 内）
    fs: {
      list: function (dir, options) {
        var o = options || {};
        var qs = '?path=' + encodeURIComponent(String(dir || '.'));
        if (o.recursive) qs += '&recursive=1';
        if (o.limit) qs += '&limit=' + encodeURIComponent(String(o.limit));
        return fsRequest('GET', '/api/workspace/list' + qs).then(function (r) {
          var entries = (r && r.entries) || [];
          return {
            path: (r && r.path) || String(dir || '.'),
            dirs: (r && r.dirs) || entries.filter(function (e) { return e.type === 'dir'; }),
            files: (r && r.files) || entries.filter(function (e) { return e.type !== 'dir'; }),
            entries: entries,
          };
        });
      },
      read: function (file, options) { return ore.readFile(file, options); },
      write: function (file, content, options) {
        var rel = String(file || '').trim();
        if (!rel) return Promise.reject(new Error('fs.write 需要 workspace 文件路径'));
        var o = options || {};
        function send(value, encoding) {
          var body = { path: rel, content: value, append: o.append === true };
          if (encoding || o.encoding) body.encoding = encoding || o.encoding;
          return fsRequest('POST', '/api/workspace/write', body);
        }
        if (typeof content === 'string') return send(content);
        if (typeof Blob !== 'undefined' && content instanceof Blob) {
          return content.arrayBuffer().then(function (buf) { return send(bytesToBase64(buf), 'base64'); });
        }
        if (typeof ArrayBuffer !== 'undefined' &&
          (content instanceof ArrayBuffer || ArrayBuffer.isView(content))) {
          return send(bytesToBase64(content), 'base64');
        }
        return send(String(content == null ? '' : content));
      },
      remove: function (file, options) {
        var o = options || {};
        return fsRequest('POST', '/api/workspace/delete', {
          path: String(file || ''), recursive: o.recursive === true,
        });
      },
      delete: function (file, options) { return ore.fs.remove(file, options); },
      rename: function (from, to) {
        return fsRequest('POST', '/api/workspace/rename', {
          from: String(from || ''), to: String(to || ''),
        });
      },
      mkdir: function (dir) {
        return fsRequest('POST', '/api/workspace/mkdir', { path: String(dir || '') });
      },
      // 可直接用于 <img src> / fetch 的宿主 URL
      url: function (file) {
        return '/api/workspace/raw?path=' + encodeURIComponent(String(file || ''));
      },
    },

    // 读取 workspace 里的 SVG 源码（Promise），便于自己内联或修改
    loadSvg: function (file) {
      var src = '/api/workspace/raw?path=' + encodeURIComponent(String(file || ''));
      return fetch(src, { cache: 'no-store' }).then(function (r) {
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

    // 修改页面：scrollBottom / setDraft / sendMessage / setTheme / openSettings / openEditor / openMemory / openWindow / closeWindow / refresh / getInfo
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
        setTimeout(function () { finish({ ok: false, error: '页面操作超时' }); }, action === 'pickFile' ? 300000 : 10000);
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

    /** 向另一个 widget / 扩展页面发消息 */
    postMessage: function (targetWidgetId, msg) {
      parent.postMessage({
        __ore_widget: true,
        widgetId: widget.id,
        type: 'widget_message',
        targetWidgetId: String(targetWidgetId || ''),
        action: String((msg && msg.action) || ''),
        payload: msg ? (msg.payload == null ? null : msg.payload) : null,
      }, '*');
    },

    onMessage: function (fn) {
      if (typeof fn !== 'function') return function () {};
      msgHandlers.push(fn);
      return function () { msgHandlers = msgHandlers.filter(function (x) { return x !== fn; }); };
    },

    /** 后台任务/扩展 push 数据时触发 */
    onPush: function (fn) {
      if (typeof fn !== 'function') return function () {};
      pushHandlers.push(fn);
      return function () { pushHandlers = pushHandlers.filter(function (x) { return x !== fn; }); };
    },

    openWindow: function (opts) { return ore.pageAction('openWindow', opts || {}); },

    // 窗口管理：open / close / resize / list（resize 传 id，不传则操作当前窗口）
    windows: {
      open: function (opts) { return ore.pageAction('openWindow', opts || {}); },
      close: function (id) {
        return ore.pageAction('closeWindow', { id: String(id || widget.id || '') });
      },
      resize: function (id, size) {
        // 支持 resize({w,h}) / resize(w,h) / resize(id,{w,h})
        var explicit = !(id == null || typeof id === 'number' || (id && typeof id === 'object'));
        if (typeof id === 'number') {
          size = typeof size === 'number' ? { w: id, h: size } : { w: id };
          id = widget.id;
        } else if (id && typeof id === 'object') { size = id; id = widget.id; }
        var p = { id: String(id || widget.id || '') };
        var o = size && typeof size === 'object' ? size : {};
        var map = { x: ['x', 'left'], y: ['y', 'top'], w: ['w', 'width'], h: ['h', 'height'] };
        for (var key in map) {
          for (var i = 0; i < map[key].length; i += 1) {
            var v = Number(o[map[key][i]]);
            if (o[map[key][i]] != null && isFinite(v)) { p[key] = v; break; }
          }
        }
        if (!('x' in p) && !('y' in p) && !('w' in p) && !('h' in p)) {
          return Promise.resolve({ ok: false, error: 'resize 需要 {w,h,x,y} 中至少一项' });
        }
        return ore.pageAction('resizeWindow', p).then(function (r) {
          if (r && r.ok === false) {
            console.warn('[ore.windows.resize] ' + (r.error || '调整窗口失败') + '（id=' + p.id + '）');
          }
          if (r && typeof r === 'object' && !explicit) {
            r.scope = 'current';
            r.windowId = p.id;
            r.note = '未传 id，已作用于当前窗口 ' + p.id + '；要改其它窗口请显式传 id。';
            console.info('[ore.windows.resize] ' + r.note);
          }
          return r;
        });
      },
      list: function (opts) {
        return ore.pageAction('listWindows', { all: Boolean(opts && opts.all) }).then(function (r) {
          return (r && r.windows) || [];
        });
      },
    },

    // 打开新标签页（由宿主执行，避免沙箱 iframe 的弹窗限制）
    openLink: function (url) {
      var href = String(url || '');
      if (!/^https?:\/\//i.test(href)) return Promise.resolve({ ok: false, error: '仅支持 http/https 链接' });
      return ore.pageAction('openLink', { url: href });
    },
    requestAI: function (text) { return ore.pageAction('requestAI', { text: String(text || '') }); },
    notify: function (opts) {
      var o = {}; for (var k in (opts || {})) o[k] = opts[k];
      var cb = o.onClick;
      delete o.onClick;
      if (typeof cb === 'function') {
        var key = 'n' + Math.random().toString(36).slice(2);
        o.action = key;
        notifyHandlers[key] = cb;
      }
      return ore.pageAction('notify', o);
    },
    updateWidget: function (id, patch) {
      var p = {}; for (var k in (patch || {})) p[k] = patch[k];
      p.widgetId = String(id || widget.id);
      return ore.pageAction('updateWidget', p);
    },
    pickFile: function (opts) { return ore.pageAction('pickFile', opts || {}); },
    clipboard: {
      write: function (text) { return ore.pageAction('clipboard.write', { text: String(text == null ? '' : text) }); },
      read: function () { return ore.pageAction('clipboard.read', {}).then(function (r) { return (r && r.text) || ''; }); },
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
  // HTML 转义（survey/todo 模板等内部脚本也会用到）
  ore.esc = esc;

  /* ============================ 1.2.0 新增 API ============================ */
  var ORE_VERSION = '1.9.0';
  var destroyed = false;
  var visible = true;
  var destroyHandlers = [];
  var visibleHandlers = [];

  function runSafely(fn, args, label) {
    try { return fn.apply(null, args || []); } catch (e) { console.warn('[ore] ' + (label || '处理器') + ' 出错：', e); return undefined; }
  }

  /* 1. 响应式状态 + 局部更新 */
  function createState(initial) {
    var values = {};
    for (var k in (initial || {})) values[k] = initial[k];
    var subs = [];
    function notify(changed) {
      subs.slice().forEach(function (fn) { runSafely(fn, [values, changed || {}], 'state 订阅'); });
    }
    var api = {
      get values() { return values; },
      get: function (key) { return key == null ? values : values[key]; },
      set: function (patch) {
        if (!patch || typeof patch !== 'object') return api;
        for (var key in patch) values[key] = patch[key];
        notify(patch);
        return api;
      },
      bind: function (target, formatter) {
        var el = typeof target === 'string' ? document.querySelector(target) : target;
        if (!el) return function () {};
        var render = function () {
          var out = typeof formatter === 'function'
            ? formatter(values)
            : (typeof formatter === 'string' ? values[formatter] : values);
          if (out === undefined || out === null) return;
          if (typeof out === 'object') { try { el.textContent = JSON.stringify(out); } catch (e) { /* ignore */ } }
          else el.textContent = String(out);
        };
        render();
        subs.push(render);
        return render;
      },
      bindAttr: function (target, attr, formatter) {
        var el = typeof target === 'string' ? document.querySelector(target) : target;
        if (!el) return function () {};
        var render = function () {
          var out = typeof formatter === 'function' ? formatter(values) : values[formatter];
          if (out != null) el.setAttribute(attr, String(out));
        };
        render();
        subs.push(render);
        return render;
      },
      on: function (fn) {
        if (typeof fn !== 'function') return function () {};
        subs.push(fn);
        return function () { subs = subs.filter(function (x) { return x !== fn; }); };
      },
      destroy: function () { subs = []; },
    };
    return api;
  }
  ore.state = createState;

  // 局部替换某段 HTML（不重建整块 DOM）
  ore.patch = function (target, html) {
    var el;
    var content;
    if (html === undefined) { el = app; content = String(target == null ? '' : target); }
    else {
      el = typeof target === 'string' ? document.querySelector(target) : target;
      content = String(html == null ? '' : html);
    }
    if (!el) return false;
    if (el.__oreLastHtml === content) return false;
    el.innerHTML = content;
    el.__oreLastHtml = content;
    autoMath(el);
    reportHeight();
    return true;
  };

  /* 2. 生命周期 */
  ore.onDestroy = function (fn) {
    if (typeof fn !== 'function') return function () {};
    destroyHandlers.push(fn);
    return function () { destroyHandlers = destroyHandlers.filter(function (x) { return x !== fn; }); };
  };
  ore.onVisible = function (fn) {
    if (typeof fn !== 'function') return function () {};
    visibleHandlers.push(fn);
    return function () { visibleHandlers = visibleHandlers.filter(function (x) { return x !== fn; }); };
  };
  ore.isVisible = function () { return visible && !destroyed; };
  ore.destroy = function () {
    if (destroyed) return;
    destroyed = true;
    destroyHandlers.slice().forEach(function (fn) { runSafely(fn, [], 'onDestroy'); });
    destroyHandlers = [];
  };

  /* 4. 主题读取 */
  ore.theme = function () {
    return document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
  };
  ore.themeVar = function (name) {
    var key = String(name || '');
    if (!key) return '';
    try { return getComputedStyle(document.documentElement).getPropertyValue(key).trim(); }
    catch (e) { return ''; }
  };

  /* 5. 模态框 / Toast */
  ore.confirm = function (message, opts) {
    var o = opts || {};
    return new Promise(function (resolve) {
      var mask = document.createElement('div');
      mask.className = 'ore-modal-mask';
      var box = document.createElement('div');
      box.className = 'ore-modal-box';
      box.innerHTML = '<h3>' + esc(o.title || '请确认') + '</h3><p>' + esc(message || '') + '</p>' +
        '<div class="ore-modal-actions"><button class="ore-btn" data-ore-x="0">' + esc(o.cancelText || '取消') + '</button>' +
        '<button class="ore-btn ore-primary" data-ore-x="1">' + esc(o.okText || '确定') + '</button></div>';
      mask.appendChild(box);
      function done(v) {
        try { document.body.removeChild(mask); } catch (e) { /* ignore */ }
        resolve(Boolean(v));
      }
      box.querySelector('[data-ore-x="0"]').onclick = function () { done(false); };
      box.querySelector('[data-ore-x="1"]').onclick = function () { done(true); };
      mask.addEventListener('click', function (e) { if (e.target === mask) done(false); });
      document.body.appendChild(mask);
      reportHeight();
    });
  };
  ore.toast = function (message, kind) {
    var el = document.createElement('div');
    var k = String(kind || '');
    el.className = 'ore-toast-pop' + (k === 'ok' ? ' is-ok' : k === 'error' ? ' is-error' : (k === 'warn' || k === 'warning') ? ' is-warn' : '');
    el.textContent = String(message == null ? '' : message);
    document.body.appendChild(el);
    setTimeout(function () { try { el.remove(); } catch (e) { /* ignore */ } }, 2600);
    return el;
  };

  /* 6. 表单双向绑定 */
  ore.form = function (initial) {
    var values = {};
    for (var k in (initial || {})) values[k] = initial[k];
    var listeners = [];
    var form = {
      get values() { return values; },
      get: function (name) { return values[name]; },
      set: function (patch) {
        if (patch && typeof patch === 'object') for (var key in patch) values[key] = patch[key];
        sync();
        return form;
      },
      bind: function (root) {
        root = root || app;
        var read = function (e) {
          var el = e.target;
          if (!el || !el.name) return;
          if (el.type === 'checkbox') {
            var group = root.querySelectorAll('input[name="' + el.name + '"]');
            if (group.length > 1 || el.dataset.multi === '1') {
              values[el.name] = Array.prototype.slice.call(root.querySelectorAll('input[name="' + el.name + '"]:checked')).map(function (x) { return x.value; });
            } else values[el.name] = Boolean(el.checked);
          } else if (el.type === 'radio') {
            values[el.name] = el.value;
          } else if (el.type === 'number' || el.dataset.oreNumber === '1') {
            values[el.name] = el.value === '' ? '' : Number(el.value);
          } else {
            values[el.name] = el.value;
          }
          listeners.forEach(function (fn) { runSafely(fn, [values, el.name], 'form 订阅'); });
        };
        root.addEventListener('input', read);
        root.addEventListener('change', read);
        form._unbind = function () { root.removeEventListener('input', read); root.removeEventListener('change', read); };
        return form;
      },
      onChange: function (fn) { if (typeof fn === 'function') listeners.push(fn); return form; },
      unbind: function () { if (form._unbind) form._unbind(); form._unbind = null; },
    };
    function sync() {
      for (var name in values) {
        var els = app.querySelectorAll('[name="' + name + '"]');
        Array.prototype.forEach.call(els, function (el) {
          var v = values[name];
          if (el.type === 'checkbox') {
            if (Array.isArray(v)) el.checked = v.indexOf(el.value) >= 0;
            else el.checked = Boolean(v);
          } else if (el.type === 'radio') {
            el.checked = String(el.value) === String(v);
          } else if (el.value !== String(v == null ? '' : v)) {
            el.value = v == null ? '' : v;
          }
        });
      }
    }
    form.sync = sync;
    return form;
  };

  /* 7. widget 级持久化（沙箱无同源 storage，走宿主 localStorage） */
  function storeAction(op, key, value, scope) {
    return ore.pageAction('widgetStore', {
      op: op,
      key: String(key == null ? '' : key),
      value: value,
      scope: scope || 'widget',
      widgetId: String(widget.id || ''),
    });
  }
  function makeStore(scope) {
    return {
      get: function (key, fallback) {
        return storeAction('get', key, undefined, scope).then(function (r) {
          if (r && r.ok && r.found) return r.value;
          return fallback === undefined ? null : fallback;
        });
      },
      set: function (key, value) {
        return storeAction('set', key, value, scope).then(function (r) { return Boolean(r && r.ok); });
      },
      remove: function (key) {
        return storeAction('remove', key, undefined, scope).then(function (r) { return Boolean(r && r.ok); });
      },
      keys: function () {
        return storeAction('keys', '', undefined, scope).then(function (r) { return (r && r.keys) || []; });
      },
    };
  }
  ore.store = makeStore('widget');
  // 跨 widget / 会话共享的持久化；建议 key 自带命名空间，如 'file-browser:lastDir'
  ore.sharedStore = makeStore('shared');

  /* 全局日志：所有 widget / 扩展 / 模型共用一份；写入后任意一方都能读取 */
  function logWrite(message, opts) {
    var o = opts || {};
    return fsRequest('POST', '/api/logs', {
      message: String(message == null ? '' : message),
      level: o.level || 'info',
      source: o.source || ('widget:' + (widget.id || '')),
      data: o.data,
    }).then(function (r) { return (r && r.entry) || null; });
  }
  function logRead(opts) {
    var o = opts || {};
    var qs = 'limit=' + encodeURIComponent(o.limit || 50);
    if (o.level) qs += '&level=' + encodeURIComponent(o.level);
    if (o.source) qs += '&source=' + encodeURIComponent(o.source);
    if (o.since) qs += '&since=' + encodeURIComponent(o.since);
    if (o.order) qs += '&order=' + encodeURIComponent(o.order);
    return fsRequest('GET', '/api/logs?' + qs).then(function (r) { return (r && r.logs) || []; });
  }
  function logClear() {
    return fsRequest('DELETE', '/api/logs').then(function (r) { return Boolean(r && r.ok); });
  }
  ore.log = function (message, opts) { return logWrite(message, opts); };
  ore.log.write = logWrite;
  ore.log.read = logRead;
  ore.log.clear = logClear;

  /* 9. JSZip：widget 页面已内置，直接 new JSZip() 或 new ore.JSZip() 即可读写 zip */
  ore.JSZip = window.JSZip || null;
  ore.jszip = ore.JSZip;

  /* 数学库：宿主页面已挂到全局，可直接用 mathjs（window.math）与 nerdamer */
  ore.mathjs = window.math || null;
  ore.math = ore.mathjs;
  ore.nerdamer = window.nerdamer || null;

  /* 图表：Chart.js 已内置（window.Chart）。ore.chart(canvas, config) 创建图表并自动在销毁时清理 */
  ore.Chart = window.Chart || null;
  ore.chart = function (target, config) {
    if (!window.Chart) throw new Error('Chart.js 未加载');
    var el = typeof target === 'string' ? document.getElementById(target) : target;
    if (!el) throw new Error('找不到画布元素：' + target);
    var cfg = config || {};
    var options = Object.assign({ responsive: true, maintainAspectRatio: false }, cfg.options || {});
    var chart = new window.Chart(el, Object.assign({}, cfg, { options: options }));
    ore.onDestroy(function () { try { chart.destroy(); } catch (e) { /* ignore */ } });
    return chart;
  };
  ore.chart.destroy = function (chart) {
    try { if (chart) chart.destroy(); } catch (e) { /* ignore */ }
  };

  /* 服务端画布：@napi-rs/canvas 渲染，默认 Minecraft 字体；返回的画布可反复追加绘制 */
  ore.canvas = {
    create: function (opts) { return fsRequest('POST', '/api/canvas', opts || {}); },
    draw: function (id, ops) {
      return fsRequest('POST', '/api/canvas/' + encodeURIComponent(id) + '/draw', {
        ops: Array.isArray(ops) ? ops : [ops],
      });
    },
    get: function (id) { return fsRequest('GET', '/api/canvas/' + encodeURIComponent(id)); },
    list: function () {
      return fsRequest('GET', '/api/canvas').then(function (r) { return (r && r.canvases) || []; });
    },
    remove: function (id) {
      return fsRequest('DELETE', '/api/canvas/' + encodeURIComponent(id)).then(function (r) {
        return Boolean(r && r.ok);
      });
    },
    imageUrl: function (id, version) {
      return '/api/canvas/' + encodeURIComponent(id) + '/image' +
        (version ? '?v=' + encodeURIComponent(version) : '');
    },
  };

  /* .math 模块：按需导入并调用其 export def，函数调用返回 Promise */
  var mathNativeImport = ore.math && typeof ore.math.import === 'function' ? ore.math.import : null;
  var mathModuleRegistry = {};
  function mathModuleAlias(file) {
    return String(file || '').split(/[\\/]/).pop().replace(/\.math$/i, '');
  }
  function callMathExport(file, name, args) {
    return fsRequest('POST', '/api/math/call', {
      file: file,
      name: name,
      args: Array.isArray(args) ? args : [],
    }).then(function (r) {
      return r && Object.prototype.hasOwnProperty.call(r, 'result') ? r.result : r;
    });
  }
  function importMathModule(spec, alias) {
    var file = String(spec || '').trim();
    if (!file) return Promise.reject(new Error('ore.math.import 需要 .math 文件路径'));
    return fsRequest('POST', '/api/math/import', { file: file }).then(function (r) {
      var key = (r && r.file) || file;
      var name = String(alias || (r && r.name) || mathModuleAlias(file)).trim();
      if (!/^[A-Za-z_$][\w$]*$/.test(name)) throw new Error('别名必须是合法标识符：' + name);
      var ns = {};
      ((r && r.names) || []).forEach(function (fn) {
        ns[fn] = function () {
          return callMathExport(key, fn, Array.prototype.slice.call(arguments));
        };
      });
      mathModuleRegistry[name] = ns;
      if (ore.math) {
        if (!(name in ore.math)) ore.math[name] = ns;
      }
      return ns;
    });
  }
  if (ore.math) {
    ore.math.modules = mathModuleRegistry;
    ore.math.import = function (spec, alias) {
      if (typeof spec === 'string' && /\.math$/i.test(spec.trim())) return importMathModule(spec, alias);
      if (mathNativeImport) return mathNativeImport.apply(this, arguments);
      throw new Error('ore.math.import 需要 .math 文件路径');
    };
  }

  /* 8. 版本 / 特性检测 */
  var FEATURES = {
    state: true, patch: true, onDestroy: true, onVisible: true,
    postMessage: true, onMessage: true, onPush: true,
    theme: true, themeVar: true, confirm: true, toast: true, form: true, store: true,
    sharedStore: true, fs: true, log: true, chart: Boolean(window.Chart), canvas: true,
    icon: true, download: true, clipboard: true, drag: true, console: true,
    requestAI: true, openWindow: true, openLink: true, updateWidget: true, notify: true, pickFile: true,
    windows: true,
    pageInfo: true, pageAction: true, mount: true, append: true, svg: true, katex: true,
    lit: Boolean(window.Lit),
    mathjs: Boolean(window.math),
    mathImport: Boolean(ore.math),
    nerdamer: Boolean(window.nerdamer),
    jszip: Boolean(window.JSZip),
    oreui: Boolean(window.OreUI),
  };
  ore.version = ORE_VERSION;
  ore.features = FEATURES;
  ore.supports = function (name) { return Boolean(FEATURES[String(name || '')]); };
  /* Lit 运行时（含 LitElement / html / render / 常用指令）；组件默认 light DOM，Tailwind 直接生效 */
  ore.lit = window.Lit || null;

  /* 14. 从 workspace 导入 JS（可复用的本地脚本/模块） */
  var importedScripts = {};
  ore.importJS = function (file, options) {
    var src = String(file || '').trim();
    if (!src) return Promise.reject(new Error('importJS 需要文件路径'));
    var o = options || {};
    var url = /^https?:\/\//i.test(src) ? src : '/api/workspace/raw?path=' + encodeURIComponent(src);
    if (o.module) {
      return import(/* @vite-ignore */ url).catch(function (err) {
        throw new Error('模块导入失败：' + ((err && err.message) || err));
      });
    }
    if (importedScripts[url]) return importedScripts[url];
    importedScripts[url] = new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = url;
      s.async = true;
      s.onload = function () { resolve(window); };
      s.onerror = function () { delete importedScripts[url]; reject(new Error('脚本加载失败：' + src)); };
      document.head.appendChild(s);
    });
    return importedScripts[url];
  };
  ore.importScript = ore.importJS;

  /* 15. Tailwind 子集：自动收集 class，按需向后端索取对应 utilities */
  var twLoaded = {};
  var twQueue = {};
  var twTimer = null;
  var twReady = false;
  var TW_ALWAYS = /^(flex|grid|block|inline|inline-block|inline-flex|hidden|contents|relative|absolute|fixed|sticky|static|visible|invisible|collapse|table|inline-table|isolate|antialiased|subpixel-antialiased|italic|overline|line-through|underline|truncate|uppercase|lowercase|capitalize|border|shadow|rounded|transition|transform|transform-gpu|filter|backdrop-filter|container|grow|shrink|sr-only)$/;
  function twAdd(token) {
    var t = String(token || '').trim();
    if (!t || t.length > 100 || twLoaded[t] || twQueue[t]) return;
    if (/[\s"'`<>{}]/.test(t) || /^https?:/i.test(t) || t.indexOf('://') >= 0) return;
    if (!/[-:[/\]!.%#&>+~()*,]/.test(t) && !TW_ALWAYS.test(t)) return;
    twQueue[t] = 1;
  }
  function twCollectNode(node) {
    if (!node || node.nodeType !== 1) return;
    var cl = node.className;
    if (typeof cl === 'string') cl.split(/\s+/).forEach(twAdd);
    else if (cl && typeof cl.baseVal === 'string') cl.baseVal.split(/\s+/).forEach(twAdd);
    if (node.querySelectorAll) {
      node.querySelectorAll('[class]').forEach(function (el) {
        var c = el.className;
        if (typeof c === 'string') c.split(/\s+/).forEach(twAdd);
      });
    }
  }
  function twCollectAll() {
    document.querySelectorAll('[class]').forEach(function (el) {
      var c = el.className;
      if (typeof c === 'string') c.split(/\s+/).forEach(twAdd);
    });
    var scripts = document.getElementsByTagName('script');
    for (var i = 0; i < scripts.length; i += 1) {
      var s = scripts[i];
      if (s.hasAttribute('data-ore-runtime')) continue;
      var text = s.textContent || '';
      var re = /(['"`])([^'"`\n]{2,300})\1/g;
      var m;
      while ((m = re.exec(text))) m[2].split(/\s+/).forEach(twAdd);
    }
  }
  var twRetry = 0;
  function twFlush() {
    var list = Object.keys(twQueue);
    if (!list.length) return Promise.resolve('');
    twQueue = {};
    return fetch('/api/tailwind', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ classes: list }),
    }).then(function (r) {
      return r.ok ? r.text() : Promise.reject(new Error('HTTP ' + r.status));
    }).then(function (css) {
      twRetry = 0;
      list.forEach(function (c) { twLoaded[c] = 1; });
      if (!css) return '';
      var st = document.getElementById('ore-tailwind');
      if (!st) {
        st = document.createElement('style');
        st.id = 'ore-tailwind';
        document.head.appendChild(st);
      }
      st.textContent += '\n' + css;
      return css;
    }).catch(function () {
      // 请求失败时放回队列，并按 0.8s / 1.6s / 2.4s 退避重试（最多 3 次）
      list.forEach(function (c) { if (!twLoaded[c]) twQueue[c] = 1; });
      if (twRetry < 3) {
        twRetry += 1;
        setTimeout(function () { twFlush(); }, 800 * twRetry);
      }
      return '';
    });
  }
  function twSchedule() {
    if (twTimer) clearTimeout(twTimer);
    twTimer = setTimeout(function () { twTimer = null; twFlush(); }, 120);
  }
  function twStart() {
    if (twReady) return;
    twReady = true;
    twCollectAll();
    twSchedule();
    try {
      new MutationObserver(function (muts) {
        muts.forEach(function (m) {
          if (m.type === 'attributes') twCollectNode(m.target);
          else if (m.type === 'childList') {
            m.addedNodes.forEach(function (n) { if (n.nodeType === 1) twCollectNode(n); });
          }
        });
        twSchedule();
      }).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
    } catch (e) { /* ignore */ }
  }
  ore.tailwind = function (extra) {
    if (Array.isArray(extra)) extra.forEach(twAdd);
    else if (typeof extra === 'string') extra.split(/\s+/).forEach(twAdd);
    return twFlush().then(function () { return true; });
  };
  ore.tailwind.refresh = ore.tailwind;
  ore.tailwind.collect = twCollectAll;
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { setTimeout(twStart, 0); });
  } else {
    setTimeout(twStart, 0);
  }
  FEATURES.importJS = true;
  FEATURES.tailwind = true;
  FEATURES.readFile = true;

  /* 9. 图标集 */
  var ICONS = {
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    close: '<path d="M18 6 6 18M6 6l12 12"/>',
    play: '<path d="M7 4v16l13-8z"/>',
    pause: '<path d="M7 4h4v16H7zM15 4h4v16h-4z"/>',
    refresh: '<path d="M21 12a9 9 0 1 1-3-6.7M21 4v5h-5"/>',
    download: '<path d="M12 3v12m0 0 4-4m-4 4-4-4M4 21h16"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    minus: '<path d="M5 12h14"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M19 12a7 7 0 0 0-.1-1l2-1.5-2-3.5-2.4 1a7 7 0 0 0-1.7-1L14.5 3h-5l-.3 2.5a7 7 0 0 0-1.7 1l-2.4-1-2 3.5L5 11a7 7 0 0 0 0 2l-2 1.5 2 3.5 2.4-1a7 7 0 0 0 1.7 1L9.5 21h5l.3-2.5a7 7 0 0 0 1.7-1l2.4 1 2-3.5L19 13a7 7 0 0 0 .1-1z"/>',
    trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5 19 19M19 5l-1.5 1.5M6.5 17.5 5 19"/>',
    moon: '<path d="M20 14A8 8 0 0 1 10 4a8 8 0 1 0 10 10z"/>',
    chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
    arrowRight: '<path d="M5 12h14m0 0-6-6m6 6-6 6"/>',
    external: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
    alert: '<path d="M12 3 2 21h20z"/><path d="M12 9v6M12 18h.01"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7h.01"/>',
    spark: '<path d="M12 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2z"/>',
  };
  ore.icon = function (name, options) {
    var o = options || {};
    var body = ICONS[String(name || '')];
    if (!body) return '';
    var size = Number(o.size) || 18;
    return '<svg class="ore-icon' + (o.className ? ' ' + esc(o.className) : '') + '" width="' + size + '" height="' + size +
      '" viewBox="0 0 24 24" fill="none" stroke="' + esc(o.color || 'currentColor') + '" stroke-width="' +
      (o.strokeWidth || 1.8) + '" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + body + '</svg>';
  };

  /* 10. 下载文件：优先交给宿主页面执行，绕过 iframe sandbox 对 <a download> 的限制 */
  function localDownload(filename, content, mime) {
    try {
      var blob = content instanceof Blob ? content : new Blob([content == null ? '' : content], { type: mime });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = String(filename || 'download.txt');
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
      return true;
    } catch (e) {
      ore.toast('下载失败：' + ((e && e.message) || e), 'error');
      return false;
    }
  }
  ore.download = function (filename, content, mime) {
    var name = String(filename || 'download.txt');
    var type = mime || 'text/plain;charset=utf-8';
    function fail() { return localDownload(name, content, type); }
    try {
      if (typeof Blob !== 'undefined' && content instanceof Blob) {
        content.arrayBuffer().then(function (buf) {
          return ore.pageAction('download', {
            filename: name,
            mime: type || 'application/octet-stream',
            buffer: buf,
          });
        }).then(function (r) {
          if (!r || r.ok === false) fail();
        }).catch(fail);
        return true;
      }
      if (typeof ArrayBuffer !== 'undefined'
        && (content instanceof ArrayBuffer || ArrayBuffer.isView(content))) {
        ore.pageAction('download', {
          filename: name,
          mime: type || 'application/octet-stream',
          buffer: content,
        }).then(function (r) { if (!r || r.ok === false) fail(); }).catch(fail);
        return true;
      }
      ore.pageAction('download', {
        filename: name,
        mime: type,
        text: String(content == null ? '' : content),
      }).then(function (r) { if (!r || r.ok === false) fail(); }).catch(fail);
      return true;
    } catch (e) {
      return fail();
    }
  };

  /* 12. widget 内部拖拽（悬浮窗拖拽由平台统一处理） */
  ore.drag = function (el, onMove, options) {
    el = typeof el === 'string' ? document.querySelector(el) : el;
    if (!el) return function () {};
    var o = options || {};
    var start = null;
    function detach() {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    }
    function down(e) {
      if (start) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      start = { x: e.clientX, y: e.clientY, onlyX: o.axis === 'x', onlyY: o.axis === 'y' };
      try { el.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      // window 级监听：指针移出元素或划过 iframe 边界时仍能继续拖动
      window.addEventListener('pointermove', move, { passive: false });
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', up);
      e.preventDefault();
    }
    function move(e) {
      if (!start) return;
      if (e.cancelable) e.preventDefault();
      var info = { x: e.clientX, y: e.clientY, dx: e.clientX - start.x, dy: e.clientY - start.y };
      if (start.onlyX) info.dy = 0;
      if (start.onlyY) info.dx = 0;
      runSafely(onMove, [info, e], 'drag');
    }
    function up() { start = null; detach(); }
    el.style.touchAction = 'none';
    el.addEventListener('pointerdown', down);
    return function () {
      detach();
      el.removeEventListener('pointerdown', down);
    };
  };

  /* 13. 调试日志 / 面板 */
  var debugEntries = [];
  var debugPanel = null;
  function debugPush(level, args) {
    var text = args.map(function (a) {
      if (a instanceof Error) return a.stack || a.message;
      if (typeof a === 'object') { try { return JSON.stringify(a); } catch (e) { return String(a); } }
      return String(a);
    }).join(' ');
    debugEntries.push('[' + level + '] ' + text);
    if (debugEntries.length > 200) debugEntries.shift();
    if (debugPanel) debugPanel.textContent = debugEntries.join('\n');
    try { parent.postMessage({ __ore_widget: true, widgetId: widget.id, type: 'debug', level: level, text: text }, '*'); } catch (e) { /* ignore */ }
  }
  ore.console = {
    log: function () { debugPush('log', Array.prototype.slice.call(arguments)); },
    info: function () { debugPush('info', Array.prototype.slice.call(arguments)); },
    warn: function () { debugPush('warn', Array.prototype.slice.call(arguments)); },
    error: function () { debugPush('error', Array.prototype.slice.call(arguments)); },
  };
  ore.debug = function (on) {
    if (on === false) {
      if (debugPanel) { debugPanel.remove(); debugPanel = null; }
      return false;
    }
    if (!debugPanel) {
      debugPanel = document.createElement('div');
      debugPanel.className = 'ore-debug-panel';
      var close = document.createElement('button');
      close.className = 'ore-debug-close';
      close.textContent = '× 关闭调试';
      close.onclick = function () { ore.debug(false); };
      debugPanel.appendChild(close);
      debugPanel.appendChild(document.createTextNode('\n' + debugEntries.join('\n')));
      document.body.appendChild(debugPanel);
    }
    reportHeight();
    return true;
  };

  /* 14. oreui-web 完整组件库（bundle 加载成功时可用） */
  ore.ui = window.OreUI || null;
  ore.oreui = window.OreUI || null;
  // Lit 场景默认使用 Ore UI 组件：ore.lit.OreButton / ore.lit.oreui 等
  if (ore.lit && window.OreUI) {
    ore.lit.oreui = window.OreUI;
    ore.lit.ui = window.OreUI;
    Object.keys(window.OreUI).forEach(function (name) {
      if (!(name in ore.lit)) ore.lit[name] = window.OreUI[name];
    });
  }

  // 未知 API 不再抛 TypeError：记录警告并返回空字符串，让界面其余部分继续渲染
  var oreApi = new Proxy(ore, {
    get: function (target, prop) {
      if (prop in target) return target[prop];
      if (typeof prop === 'string') {
        console.warn('[ore] 未知 API：ore.' + prop + '（可用：state/patch/onDestroy/onVisible/theme/themeVar/confirm/toast/form/store/sharedStore/log/chart/canvas/fs/icon/download/drag/console；text/heading/label/select/button/input/textarea/checkbox/radio/rating/tag/card/cardBody/katex/svg/list/row/col/space/formValue/pageInfo/onPage/pageAction/mount/on/emit/status/config；windows/openWindow/requestAI/updateWidget/postMessage/onMessage/onPush）');
      }
      return function () { return ''; };
    },
  });

  window.ore = oreApi;

  // 把常用 API 挂到全局，兼容模型漏写 ore. 的写法（例如 muted(...)）
  [
    'text', 'heading', 'label', 'select', 'button', 'input', 'textarea', 'checkbox',
    'radio', 'rating', 'tag', 'card', 'cardBody', 'katex', 'svg', 'loadSvg', 'inlineSvg',
    'readFile', 'readText', 'readJSON',
    'list', 'row', 'col', 'space', 'formValue', 'pageInfo', 'onPage', 'offPage',
    'pageAction', 'mount', 'append', 'on', 'emit', 'config', 'muted', 'divider',
    'reportHeight', 'array', 'hook', 'page', 'state', 'patch', 'onDestroy', 'onVisible',
    'theme', 'themeVar', 'confirm', 'form', 'icon', 'download', 'drag', 'supports', 'debug',
    'postMessage', 'onMessage', 'onPush', 'openWindow', 'requestAI', 'updateWidget', 'windows',
    'mathjs', 'nerdamer',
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
    if (d.__ore_widget_msg === true) {
      msgHandlers.slice().forEach(function (fn) {
        try { fn({ from: d.fromWidgetId, action: d.action, payload: d.payload }); } catch (err) { console.warn('[ore] onMessage 处理器出错：', err); }
      });
      return;
    }
    if (d.__ore_widget_push === true) {
      pushHandlers.slice().forEach(function (fn) {
        try { fn(d.data, d.widget); } catch (err) { console.warn('[ore] onPush 处理器出错：', err); }
      });
      return;
    }
    if (d.__ore_notify_click === true && d.key && notifyHandlers[d.key]) {
      try { notifyHandlers[d.key](); } catch (err) { console.warn('[ore] 通知点击处理器出错：', err); }
      delete notifyHandlers[d.key];
      return;
    }
    if (d.__ore_need_height) reportHeight();
  });

  // 宿主下发生命周期事件：关闭时清理定时器，折叠/展开时暂停或恢复
  window.addEventListener('message', function (e) {
    var d = e.data || {};
    if (d.__ore_lifecycle !== true) return;
    if (d.action === 'destroy') {
      ore.destroy();
    } else if (d.action === 'visible') {
      visible = Boolean(d.visible);
      visibleHandlers.slice().forEach(function (fn) { runSafely(fn, [visible], 'onVisible'); });
    }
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
        '<p class="ore-muted">可用 API：组件 text/heading/card/button/input/katex/svg，渲染 mount/append/patch，状态 state，表单 form/formValue，生命周期 onDestroy/onVisible，交互 on/emit，页面 pageInfo/onPage/pageAction，通信 postMessage/onMessage/onPush，主题 theme/themeVar，存储 store，反馈 toast/confirm/notify，导出 download/clipboard，调试 console/debug。完整签名见 skill/tools/ore-api.md。</p>' +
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
