import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const ENV_PATH = path.join(ROOT, '.env')

// Real environment variables win over .env.
if (fs.existsSync(ENV_PATH)) process.loadEnvFile(ENV_PATH)

/** Public URL prefix (e.g. /chariot). Empty string = site root. Single source: BASE_PATH in .env. */
export function normalizeBasePath(raw) {
  const value = String(raw || '').trim()
  if (!value || value === '/') return ''
  const withSlash = value.startsWith('/') ? value : `/${value}`
  return withSlash.replace(/\/+$/, '')
}

export const BASE_PATH = normalizeBasePath(process.env.BASE_PATH)
