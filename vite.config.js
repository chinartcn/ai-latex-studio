import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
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
