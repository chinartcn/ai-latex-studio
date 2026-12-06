import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/* 把 Chart.js 官方 UMD 浏览器构建复制到 vendor/chart/。
   这样运行时不依赖 node_modules，离线运行包也能直接使用。 */
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = path.join(root, 'node_modules', 'chart.js', 'dist', 'chart.umd.js');
const dir = path.join(root, 'vendor', 'chart');
const out = path.join(dir, 'chart.umd.js');

if (!fs.existsSync(src)) {
  console.error(`未找到 ${src}，请先执行 npm install`);
  process.exit(1);
}
fs.mkdirSync(dir, { recursive: true });
fs.copyFileSync(src, out);
const kb = (fs.statSync(out).size / 1024).toFixed(1);
console.log(`已复制 Chart.js UMD 构建 → vendor/chart/chart.umd.js（${kb} KB）`);
