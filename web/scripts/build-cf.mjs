import { execSync } from 'node:child_process'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { posix, resolve } from 'node:path'

const web = resolve(import.meta.dirname, '..')
const root = resolve(web, '..')
const deploy = resolve(root, '.wrangler/deploy')
const databaseId = process.env.D1_DATABASE_ID?.trim()

// Never leave an old database selected after a missing variable or failed rebuild.
rmSync(deploy, { recursive: true, force: true })
if (databaseId && !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(databaseId))
  throw new Error('D1_DATABASE_ID 必须是有效的 UUID')
if (!databaseId && process.env.WORKERS_CI === '1')
  throw new Error('请在 Workers Builds 构建变量中设置 D1_DATABASE_ID，避免发布时移除 DB 绑定')

// npm and Vite only build the assets. They don't need deployment or runtime values.
const env = { ...process.env }
delete env.D1_DATABASE_ID
delete env.D1_DATABASE_NAME
delete env.TOOLBOX_TOKEN
const options = { cwd: web, stdio: 'inherit', env }
if (
  !existsSync(resolve(web, 'node_modules/.package-lock.json')) ||
  !existsSync(resolve(web, 'node_modules/@cloudflare/workers-types/index.d.ts'))
) {
  // npm 11 rejects allow-scripts inherited from npm run or npx. Let ci read its own npmrc.
  if (env.npm_command) delete env.npm_config_allow_scripts
  execSync('npm ci --no-audit --no-fund', options)
}
execSync('npm run build:cf', options)

if (databaseId) {
  // TypeScript is available after npm ci and understands Wrangler's JSONC comments.
  const { default: ts } = await import('typescript')
  const { config, error } = ts.readConfigFile(resolve(root, 'wrangler.jsonc'), ts.sys.readFile)
  if (error) throw new Error(ts.flattenDiagnosticMessageText(error.messageText, '\n'))
  const { name, main, compatibility_date, assets } = config
  const generated = {
    name,
    main: posix.join('../..', main),
    compatibility_date,
    assets: { ...assets, directory: posix.join('../..', assets.directory) },
    d1_databases: [
      {
        binding: 'DB',
        database_name: process.env.D1_DATABASE_NAME?.trim() || 'tarkov-tools',
        database_id: databaseId,
        migrations_dir: '../../migrations',
      },
    ],
  }
  mkdirSync(deploy, { recursive: true })
  writeFileSync(resolve(deploy, 'wrangler.json'), JSON.stringify(generated, null, 2) + '\n')
  writeFileSync(resolve(deploy, 'config.json'), '{"configPath":"./wrangler.json"}\n')
} else {
  console.warn('未设置 D1_DATABASE_ID，仅构建前端。请配置数据库后重新构建再部署。')
}
