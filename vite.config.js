import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      // lucide-react 走预打包单文件（scripts/build-vendor-lucide.mjs），避免 Vite 每次解析整个包
      'lucide-react': fileURLToPath(new URL('./vendor/lucide/lucide-react.esm.js', import.meta.url)),
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:3000',
      '/uploads': 'http://localhost:3000',
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (/node_modules\/(react|react-dom|scheduler)\//.test(id)) return 'react';
          if (id.includes('node_modules/showdown/')) return 'markdown';
          if (id.includes('node_modules/katex/')) return 'katex';
          if (id.includes('node_modules/oreui-web/') || /node_modules\/(lit|lit-html|lit-element|@lit)\//.test(id)) return 'oreui';
          return 'vendor';
        },
      },
    },
  },
});
