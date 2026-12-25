import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import path from 'path'
const host = process.env.TAURI_DEV_HOST

// https://vitejs.dev/config/
export default defineConfig(async ({ mode }) => ({
  plugins: [
    mode === 'windows' && {
      name: 'studio-windows-labels',
      enforce: 'pre',
      // Windows 宿主只打包双棋工作台，经典工具及其依赖由 Mac 入口单独加载。
      transformIndexHtml: {
        order: 'pre',
        handler(html) {
          return html.replace('/src/main.ts', '/src/windows.ts')
        },
      },
      transform(source, id) {
        if (!id.includes('/studio/') || !/\.(vue|js)$/.test(id)) return
        return source
          .replaceAll('⌘ ⇧ ', 'Ctrl+Shift+')
          .replaceAll('⌘⇧', 'Ctrl+Shift+')
          .replace(/⌘ ?/g, 'Ctrl+')
          .replaceAll('⌃ ⌥ .', 'Ctrl+Alt+.')
          .replaceAll('紧急停止走棋和续盘', '紧急停止走棋')
          .replaceAll('PGO 优化', 'Windows x64')
      },
    },
    vue(),
  ],
  esbuild: { pure: ['console.log', 'console.debug', 'console.info'] },
  base: './',
  // WebView2 loads ES modules directly. IIFE asset URLs depend on
  // document.currentScript, which is null in a module script.
  build:
    mode === 'windows'
      ? { target: 'es2020' }
      : {
          target: 'safari16',
          rollupOptions: {
            output: { inlineDynamicImports: true, format: 'iife' },
          },
        },
  resolve: {
    alias: {
      '@tauri-apps/api/core': path.resolve(__dirname, './src/native.ts'),
      '@tauri-apps/api/event': path.resolve(__dirname, './src/native.ts'),
      '@': path.resolve(__dirname, './src'),
    },
  },

  // Include audio files as assets
  assetsInclude: ['**/*.wav'],

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: 'ws',
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      // 3. tell vite to ignore watching `src-tauri` and autosave files
      ignored: [
        '**/src-tauri/**',
        '**/Autosave.json',
        '**/config.ini',
        '**/jieqi_openings.jb',
      ],
    },
  },
}))
