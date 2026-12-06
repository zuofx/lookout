import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

function normalizeBasePath(raw: string | undefined) {
  const value = String(raw || '').trim()
  if (!value || value === '/') return '/'
  const withSlash = value.startsWith('/') ? value : `/${value}`
  return `${withSlash.replace(/\/+$/, '')}/`
}

export default defineConfig({
  base: normalizeBasePath(process.env.BASE_PATH),
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        // Use LOOKOUT_API_PORT when developing alongside production LOOKOUT on 3847.
        target: `http://127.0.0.1:${process.env.LOOKOUT_API_PORT || process.env.PORT || 3847}`,
        changeOrigin: true,
        ws: true,
      },
    },
  },
})
