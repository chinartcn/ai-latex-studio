/* 运行在 sandbox iframe 内的 Ore UI 运行环境。
   由后端在生成 widget 文档时内联到 <script> 中；不使用 import/export。 */
(function () {
  'use strict';

  var W = window.__ORE__ || {};
  var widget = W.widget || {};
  var data = W.data || {};
  var handlers = {};
  var app = document.getElementById('app');

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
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

    divider: function () { return '<hr class="ore-divider" />'; },

    title: function (text, sub) {
      return '<h2>' + esc(text) + '</h2>' + (sub ? '<p class="ore-muted">' + esc(sub) + '</p>' : '');
    },

    muted: function (text) { return '<p class="ore-muted">' + esc(text) + '</p>'; },

    mount: function (html) {
      app.innerHTML = String(html || '');
      reportHeight();
    },

    append: function (html) {
      app.insertAdjacentHTML('beforeend', String(html || ''));
      reportHeight();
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
      }, '*');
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

  window.ore = ore;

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
    if (d.__ore_theme) {
      document.documentElement.setAttribute('data-theme', d.__ore_theme);
    }
  });

  function boot() {
    try {
      if (typeof window.render === 'function') {
        var ret = window.render({ ore: ore, data: data, widget: widget });
        if (typeof ret === 'string' && !app.innerHTML.trim()) ore.mount(ret);
      }
      reportHeight();
    } catch (err) {
      app.innerHTML = '<pre class="ore-error">' + esc((err && err.stack) || err) + '</pre>';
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
