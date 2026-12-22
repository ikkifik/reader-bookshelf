import { defineConfig } from 'vite'
import { svelte } from '@sveltejs/vite-plugin-svelte'
import { fileURLToPath } from 'node:url'

const host = process.env.TAURI_DEV_HOST

export default defineConfig({
  plugins: [
    svelte({
      onwarn: (w, handler) => {
        if (w.code?.endsWith('_deprecated')) return
        handler?.(w)
      },
    }),
    {
      // foliate-js ships a pdf.js adapter we don't use; stub it to keep the bundle small
      name: 'stub-foliate-pdf',
      enforce: 'pre',
      resolveId(id, importer) {
        if (id === './pdf.js' && importer?.includes('foliate-js'))
          return fileURLToPath(new URL('./src/lib/foliate-pdf-stub.js', import.meta.url))
      },
    },
  ],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host ? { protocol: 'ws', host, port: 1421 } : undefined,
    watch: { ignored: ['**/src-tauri/**'] },
  },
  envPrefix: ['VITE_', 'TAURI_ENV_*'],
  build: {
    target: 'es2022',
    minify: 'esbuild',
    sourcemap: false,
    chunkSizeWarningLimit: 1500,
  },
  optimizeDeps: { exclude: ['foliate-js'] },
})
