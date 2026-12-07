import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

/* 把 lucide 图标库预打包到 vendor/lucide/，让 Vite 构建直接透传单文件（Termux 等慢设备构建提速），
   并通过 /vendor/lucide 静态服务供 widget / 扩展页面（无 React 的 iframe）使用。
   - lucide-react.esm.js：React 版单文件（external react），只包含 src/client 实际 import 的图标
     （全量包直接 alias 会因项目内文件不读 sideEffects 而无法 tree-shake，导致 bundle 膨胀）
   - lucide.global.js：vanilla 版 IIFE 全局 lucide，iframe 内 <script src="/vendor/lucide/lucide.global.js"> 后
     用 lucide.createIcons({ icons: lucide.icons }) 或 lucide.icons.<Name> 取路径数据 */

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'vendor', 'lucide');
fs.mkdirSync(outDir, { recursive: true });

/** 扫描 src/client 中对 lucide-react 的具名导入，生成只含用到图标的 entry */
function collectUsedIcons() {
  const names = new Set();
  const files = [];
  (function walk(d) {
    for (const f of fs.readdirSync(d)) {
      const p = path.join(d, f);
      if (fs.statSync(p).isDirectory()) walk(p);
      else if (/\.(jsx?|mjs)$/.test(f)) files.push(p);
    }
  })(path.join(root, 'src', 'client'));
  const re = /import\s*\{([^}]+)\}\s*from\s*['"]lucide-react['"]/g;
  for (const f of files) {
    const src = fs.readFileSync(f, 'utf8');
    let m;
    while ((m = re.exec(src)) !== null) {
      for (const raw of m[1].split(',')) {
        const name = raw.trim().split(/\s+as\s+/)[0].trim(); // Image as ImageIcon → Image
        if (/^[A-Za-z_$][\w$]*$/.test(name)) names.add(name);
      }
    }
  }
  return [...names].sort();
}

const used = collectUsedIcons();
if (!used.length) {
  console.error('未在 src/client 中发现 lucide-react 导入，跳过预打包');
  process.exit(1);
}
const entryFile = path.join(outDir, 'lucide-react.entry.js');
fs.writeFileSync(entryFile, `export { ${used.join(', ')} } from 'lucide-react';\n`, 'utf8');

const common = { bundle: true, minify: true, logLevel: 'warning', absWorkingDir: root };

await build({
  ...common,
  entryPoints: [entryFile],
  format: 'esm',
  external: ['react', 'react-dom', 'react/jsx-runtime'],
  outfile: path.join(outDir, 'lucide-react.esm.js'),
});
console.log(`已打包 lucide-react（${used.length} 个图标）→ vendor/lucide/lucide-react.esm.js（${(fs.statSync(path.join(outDir, 'lucide-react.esm.js')).size / 1024).toFixed(0)} KB）`);

await build({
  ...common,
  entryPoints: ['lucide'],
  format: 'iife',
  globalName: 'lucide',
  outfile: path.join(outDir, 'lucide.global.js'),
});
console.log(`已打包 lucide → vendor/lucide/lucide.global.js（${(fs.statSync(path.join(outDir, 'lucide.global.js')).size / 1024).toFixed(0)} KB）`);
