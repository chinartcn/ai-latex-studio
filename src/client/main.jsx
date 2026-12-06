import React from 'react';
import { createRoot } from 'react-dom/client';
// 只注册实际用到的 oreui-web 组件（避免整包 27 个组件进入首屏）
import 'oreui-web/button';
import 'oreui-web/switch';
import 'oreui-web/tag';
import 'oreui-web/spinner';
import 'oreui-web/divider';
import 'oreui-web/styles.css';
import 'katex/dist/katex.min.css';
import './styles.css';
import App from './App.jsx';

// 主题在 React 挂载前落定，避免首屏闪白/闪黑
(function initTheme() {
  const saved = localStorage.getItem('ailatex-theme');
  const prefersLight = window.matchMedia?.('(prefers-color-scheme: light)').matches;
  document.documentElement.dataset.theme = saved || (prefersLight ? 'light' : 'dark');
})();

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
