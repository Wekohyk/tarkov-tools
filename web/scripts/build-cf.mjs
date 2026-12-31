import { execSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'

const web = resolve(import.meta.dirname, '..')
const options = { cwd: web, stdio: 'inherit' }

if (
  !existsSync(resolve(web, 'node_modules/.package-lock.json')) ||
  !existsSync(resolve(web, 'node_modules/@cloudflare/workers-types/index.d.ts'))
) {
  // npm 11 rejects npx's exported allow-scripts flag for project installs. Let ci read its own npmrc.
  const env = { ...process.env }
  if (env.npm_command === 'exec') delete env.npm_config_allow_scripts
  execSync('npm ci --no-audit --no-fund', { ...options, env })
}
execSync('npm run build:cf', options)
