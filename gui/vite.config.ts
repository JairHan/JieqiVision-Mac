import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

// https://vitejs.dev/config/
export default defineConfig(async ({ mode }) => ({
  plugins: [
    mode === 'windows' && {
      name: 'studio-windows-labels',
      enforce: 'pre',
      transform(source, id) {
        if (!id.includes('/studio/') || !/\.(vue|js)$/.test(id)) return
        return source.replaceAll('⌘ ⇧ ', 'Ctrl+Shift+').replaceAll('⌘⇧', 'Ctrl+Shift+')
          .replace(/⌘ ?/g, 'Ctrl+').replaceAll('⌃ ⌥ .', 'Ctrl+Alt+.')
          .replaceAll('紧急停止走棋和续盘', '紧急停止走棋')
          .replaceAll('PGO 优化', 'Windows x64')
      },
    },
    vue(),
  ],
  esbuild: { pure: ['console.log','console.debug','console.info'] },
  base:'./',
  // WebView2 loads ES modules directly. IIFE asset URLs depend on
  // document.currentScript, which is null in a module script.
  build: mode === 'windows'
    ? { target: 'es2020' }
    : { target: 'safari16', rollupOptions: { output: { inlineDynamicImports: true, format: 'iife' } } },
}))
