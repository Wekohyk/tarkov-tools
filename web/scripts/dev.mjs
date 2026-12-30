import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'
import { backendTarget } from './backend.ts'

const web = resolve(import.meta.dirname, '..')
const root = resolve(web, '..')
const shutdown = new AbortController()
const { signal } = shutdown
const children = new Set()
let buildDir

for (const name of ['SIGINT', 'SIGTERM']) process.on(name, () => shutdown.abort())

async function run(label, command, args, options) {
  signal.throwIfAborted()
  const child = spawn(command, args, { windowsHide: true, ...options })
  children.add(child)
  try {
    for (const stream of ['stdout', 'stderr']) {
      if (!child[stream]) continue
      const lines = createInterface({ input: child[stream], crlfDelay: Infinity })
      lines.on('line', (line) => process[stream].write(`[go] ${line}\n`))
    }
    const [code, reason] = await once(child, 'close')
    if (code !== 0) throw new Error(`${label}异常退出（${reason || `退出码 ${code}`}）`)
  } catch (error) {
    if (command === 'go' && error.code === 'ENOENT')
      throw new Error('找不到 go 命令，请安装 Go 1.26 并将其加入 PATH，或运行 npm run dev:web 仅启动前端。')
    throw error
  } finally {
    children.delete(child)
  }
}

async function stop(child) {
  const closed = once(child, 'close')
  child.kill('SIGTERM')
  const force = setTimeout(() => child.kill('SIGKILL'), 2500)
  try {
    await closed
  } finally {
    clearTimeout(force)
  }
}

async function waitForGo(address) {
  const deadline = Date.now() + 10_000
  while (Date.now() < deadline) {
    const response = await fetch(`http://${address}/api/config`, {
      method: 'HEAD',
      signal: AbortSignal.any([signal, AbortSignal.timeout(1000)]),
    }).catch(() => null)
    if (response?.ok) return
    await delay(100, undefined, { signal })
  }
  throw new Error(`等待 Go 服务 ${address} 就绪超时`)
}

async function main() {
  const { address, isListening } = backendTarget()
  let backend
  if (await isListening()) {
    console.log(`[dev] 检测到 ${address} 已有服务运行，将直接复用`)
  } else {
    signal.throwIfAborted()
    console.log(`[dev] 正在编译并启动 Go 服务（${address}）…`)
    // Own the server PID directly. Keep interrupted builds inside the same disposable directory.
    buildDir = mkdtempSync(join(tmpdir(), 'tarkov-toolbox-dev-'))
    const binary = join(buildDir, process.platform === 'win32' ? 'tarkov-toolbox.exe' : 'tarkov-toolbox')
    await run('Go 编译', 'go', ['build', '-o', binary, './cmd/tarkov-toolbox'], {
      cwd: root,
      env: { ...process.env, CGO_ENABLED: '0', GOTMPDIR: buildDir },
    })
    backend = run('Go 服务', binary, ['--addr', address], { cwd: root }).then(() => {
      throw new Error('Go 服务意外停止')
    })
    await Promise.race([backend, waitForGo(address)])
  }

  const cli = join(web, 'node_modules/vite/bin/vite.js')
  const vite = run('Vite 进程', process.execPath, [cli, ...process.argv.slice(2)], {
    cwd: web,
    stdio: 'inherit',
  })
  await (backend ? Promise.race([backend, vite]) : vite)
}

try {
  await Promise.race([main(), once(signal, 'abort')])
} catch (error) {
  console.error(`[dev] ${error.message}`)
  process.exitCode = 1
} finally {
  shutdown.abort()
  await Promise.all([...children].map(stop))
  if (buildDir) rmSync(buildDir, { recursive: true, force: true, maxRetries: 3 })
}
