/* 把 npm 的 diff（jsdiff）打包成项目内 ESM，运行时无需安装依赖。 */
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'node_modules', 'diff', 'package.json'), 'utf8'));
const outfile = path.join(root, 'src', 'vendor', 'jsdiff.mjs');

fs.mkdirSync(path.dirname(outfile), { recursive: true });
await build({
  entryPoints: [path.join(root, 'node_modules', 'diff', 'libesm', 'index.js')],
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  target: 'node18',
  minify: true,
  outfile,
  banner: {
    js: `/*! jsdiff v${pkg.version} | MIT | https://github.com/kpdecker/jsdiff */`,
  },
});
fs.copyFileSync(path.join(root, 'node_modules', 'diff', 'LICENSE'), path.join(root, 'src', 'vendor', 'jsdiff.LICENSE'));
fs.mkdirSync(path.join(root, 'vendor', 'jsdiff'), { recursive: true });
fs.copyFileSync(path.join(root, 'node_modules', 'diff', 'LICENSE'), path.join(root, 'vendor', 'jsdiff', 'LICENSE'));
console.log(`已生成 src/vendor/jsdiff.mjs（jsdiff ${pkg.version}）`);
