import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import ts from 'typescript'

// Run the real CLI and npm against a tiny offline project, never the developer's .wrangler.
function project(t) {
  const root = mkdtempSync(join(tmpdir(), 'toolbox-cf-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const web = join(root, 'web')
  const deploy = join(root, '.wrangler/deploy')
  const script = join(web, 'scripts/build-cf.mjs')
  mkdirSync(join(web, 'scripts'), { recursive: true })
  copyFileSync(new URL('../scripts/build-cf.mjs', import.meta.url), script)
  copyFileSync(new URL('../../wrangler.jsonc', import.meta.url), join(root, 'wrangler.jsonc'))
  mkdirSync(join(root, 'node_modules'))
  symlinkSync(
    resolve(import.meta.dirname, '../node_modules/typescript'),
    join(root, 'node_modules/typescript'),
    'junction',
  )
  writeFileSync(join(web, 'package-lock.json'), JSON.stringify({ lockfileVersion: 3, packages: { '': {} } }))
  writeFileSync(join(web, 'package.json'), JSON.stringify({ scripts: { 'build:cf': 'node build.mjs' } }))
  writeFileSync(
    join(web, 'build.mjs'),
    `import { mkdirSync } from 'node:fs'
     const { D1_DATABASE_ID, D1_DATABASE_NAME, TOOLBOX_TOKEN } = process.env
     if (D1_DATABASE_ID || D1_DATABASE_NAME || TOOLBOX_TOKEN) throw new Error('Unexpected frontend variables')
     mkdirSync('dist', { recursive: true })`,
  )

  function run(vars) {
    const env = { ...process.env, npm_config_offline: 'true' }
    for (const key of ['D1_DATABASE_ID', 'D1_DATABASE_NAME', 'WORKERS_CI', 'TOOLBOX_TOKEN']) delete env[key]
    return spawnSync(process.execPath, [script], { cwd: root, env: { ...env, ...vars }, encoding: 'utf8' })
  }
  return { root, web, deploy, run }
}

test('Cloudflare build redirects Wrangler to the generated DB binding and preserves asset routing', (t) => {
  const { root, web, deploy, run } = project(t)
  const { config } = ts.readConfigFile(join(root, 'wrangler.jsonc'), ts.sys.readFile)
  assert.equal(config.build, undefined)
  assert.equal(config.d1_databases, undefined)
  const id = randomUUID()
  const build = run({
    D1_DATABASE_ID: '  ' + id + '\n',
    D1_DATABASE_NAME: '  fork-db  ',
    TOOLBOX_TOKEN: randomUUID(),
    WORKERS_CI: '1',
  })
  assert.equal(build.status, 0, build.stderr)
  assert.ok(existsSync(join(web, 'dist')))
  assert.deepEqual(JSON.parse(readFileSync(join(deploy, 'config.json'))), { configPath: './wrangler.json' })
  assert.deepEqual(JSON.parse(readFileSync(join(deploy, 'wrangler.json'))), {
    name: config.name,
    main: '../../worker/src/index.ts',
    compatibility_date: config.compatibility_date,
    assets: {
      directory: '../../web/dist',
      binding: 'ASSETS',
      not_found_handling: 'single-page-application',
      run_worker_first: ['/api/*'],
    },
    d1_databases: [
      { binding: 'DB', database_name: 'fork-db', database_id: id, migrations_dir: '../../migrations' },
    ],
  })
  const nextId = randomUUID()
  const next = run({ D1_DATABASE_ID: nextId, D1_DATABASE_NAME: ' \t ' })
  assert.equal(next.status, 0, next.stderr)
  const [db] = JSON.parse(readFileSync(join(deploy, 'wrangler.json'))).d1_databases
  assert.equal(db.database_name, 'tarkov-tools')
  assert.equal(db.database_id, nextId)
})

test('Missing D1_DATABASE_ID clears stale redirects but preserves local data and builds the frontend', (t) => {
  const { root, web, deploy, run } = project(t)
  mkdirSync(deploy, { recursive: true })
  writeFileSync(join(deploy, 'config.json'), '{}')
  mkdirSync(join(root, '.wrangler/state'))
  const build = run({ D1_DATABASE_NAME: 'name-alone-is-insufficient' })
  assert.equal(build.status, 0, build.stderr)
  assert.ok(existsSync(join(web, 'dist')))
  assert.ok(!existsSync(deploy))
  assert.ok(existsSync(join(root, '.wrangler/state')))
})

test('Invalid UUIDs and missing Workers Builds IDs fail before npm and remove stale configuration', (t) => {
  const { web, deploy, run } = project(t)
  for (const vars of [
    { D1_DATABASE_ID: 'not-a-uuid' },
    { D1_DATABASE_ID: randomUUID() + 'x' },
    { D1_DATABASE_ID: '  ', WORKERS_CI: '1' },
  ]) {
    mkdirSync(deploy, { recursive: true })
    writeFileSync(join(deploy, 'config.json'), '{}')
    const build = run(vars)
    assert.equal(build.status, 1)
    assert.match(build.stderr, /D1_DATABASE_ID/)
    assert.ok(!existsSync(deploy))
    assert.ok(!existsSync(join(web, 'dist')))
  }
})

test('A failed frontend build cannot leave Wrangler pointing at a previous database', (t) => {
  const { web, deploy, run } = project(t)
  mkdirSync(deploy, { recursive: true })
  writeFileSync(join(deploy, 'config.json'), '{}')
  writeFileSync(join(web, 'build.mjs'), "throw new Error('test build failure')")
  const build = run({ D1_DATABASE_ID: randomUUID() })
  assert.equal(build.status, 1)
  assert.match(build.stderr, /test build failure/)
  assert.ok(!existsSync(deploy))
})
