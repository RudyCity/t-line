/// <reference types="vitest" />
import { createLogger, defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { createDevLogger } from './viteDevLogger.ts';

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => {
  // Vitest only defaults NODE_ENV to "test" when the parent process has not
  // already set it. SuperAgent/Tauri release tooling commonly runs with
  // NODE_ENV=production, which makes React load its production build and
  // breaks Testing Library's act(). Keep tests hermetic without changing
  // production build behavior.
  if (mode === 'test') process.env.NODE_ENV = 'test';
  return {
  plugins: [react(), tailwindcss()],
  // Downgrade the proxy ECONNREFUSED stack trace printed while the
  // backend is still starting to a one-line warning (viteDevLogger.ts).
  customLogger: createDevLogger(createLogger()),
  server: {
    port: 5773,
    proxy: {
      '/api': {
        target: 'http://localhost:5779',
        changeOrigin: true,
        ws: true
      }
    }
  },
  build: {
    rollupOptions: {
      output: {
        // Function form keeps this config portable across Rollup (Vite 5/6) and
        // Rolldown (Vite 8), which rejects the object form of manualChunks.
        manualChunks(id: string) {
          if (id.includes('node_modules')) {
            if (id.includes('@monaco-editor')) return 'monaco';
            if (id.includes('@xterm/')) return 'terminal-vendor';
            if (
              id.includes('/react/') ||
              id.includes('/react-dom/') ||
              id.includes('lucide-react') ||
              id.includes('@visx/')
            ) {
              return 'vendor';
            }
          }
          return undefined;
        }
      }
    }
  },
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: './src/setupTests.ts',
    testTimeout: 15000
  }
  };
});
