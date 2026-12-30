import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'

test('dev reuses a listener without Go and cleans up if Go is missing on a free port', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'toolbox-launcher-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const server = createServer((socket) => socket.end()).listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.listening && server[Symbol.asyncDispose]())
  const port = server.address().port
  // Use the real Vite CLI without starting a second server or touching a personal database.
  const launch = () =>
    promisify(execFile)(process.execPath, ['./scripts/dev.mjs', '--version'], {
      cwd: new URL('../', import.meta.url),
      env: { ...process.env, TOOLBOX_PORT: String(port), PATH: dir, TMPDIR: dir, TMP: dir, TEMP: dir },
      timeout: 10_000,
    })

  const { stdout } = await launch()
  assert.ok(stdout.includes(`127.0.0.1:${port} 已有服务运行，将直接复用`))
  assert.match(stdout, /vite\//)
  assert.ok(server.listening)

  await server[Symbol.asyncDispose]()
  await assert.rejects(launch(), { code: 1, stderr: /找不到 go 命令/ })
  assert.equal(
    (await readdir(dir)).some((name) => name.startsWith('tarkov-toolbox-dev-')),
    false,
  )
})
