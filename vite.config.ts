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
        target: 'http://localhost:3847',
        changeOrigin: true,
      },
    },
  },
})
