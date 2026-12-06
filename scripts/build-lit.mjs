/* 构建 widget / 扩展页面可用的 Lit 全局包：window.Lit */
import { build } from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const source = `
import * as lit from 'lit';
import { repeat } from 'lit/directives/repeat.js';
import { classMap } from 'lit/directives/class-map.js';
import { styleMap } from 'lit/directives/style-map.js';
import { when } from 'lit/directives/when.js';
import { choose } from 'lit/directives/choose.js';
import { guard } from 'lit/directives/guard.js';
import { cache } from 'lit/directives/cache.js';
import { live } from 'lit/directives/live.js';
import { keyed } from 'lit/directives/keyed.js';

/* 默认使用 light DOM，Tailwind 与全局样式可直接生效 */
class OreElement extends lit.LitElement {
  createRenderRoot() {
    return this;
  }
}

globalThis.Lit = {
  ...lit,
  OreElement,
  repeat, classMap, styleMap, when, choose, guard, cache, live, keyed,
};
`;

await build({
  stdin: { contents: source, resolveDir: root, loader: 'js' },
  bundle: true,
  minify: true,
  format: 'iife',
  target: ['es2020'],
  legalComments: 'none',
  outfile: path.join(root, 'vendor', 'lit', 'lit.global.js'),
  logLevel: 'info',
});
