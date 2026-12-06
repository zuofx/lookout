import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'

function normalizeBasePath(raw: string | undefined) {
  const value = String(raw || '').trim()
  if (!value || value === '/') return '/'
  const withSlash = value.startsWith('/') ? value : `/${value}`
  return `${withSlash.replace(/\/+$/, '')}/`
}

export default defineConfig(({ mode }) => {
  // BASE_PATH comes from .env (real environment variables take precedence).
  const env = loadEnv(mode, process.cwd(), '')
  return {
    base: normalizeBasePath(env.BASE_PATH),
    plugins: [react()],
    server: {
      port: 5173,
      proxy: {
        '/api': {
          // Use LOOKOUT_API_PORT when developing alongside production LOOKOUT on 3847.
          target: `http://127.0.0.1:${env.LOOKOUT_API_PORT || env.PORT || 3847}`,
          changeOrigin: true,
          ws: true,
        },
      },
    },
  }
})
