import { cp, writeFile } from 'node:fs/promises'
import { createReadStream } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig, type Plugin, type ProxyOptions } from 'vite'
import vue from '@vitejs/plugin-vue'
import UnoCSS from 'unocss/vite'
import { backendTarget } from './scripts/backend.ts'

function goConfig() {
  const { port, address, isListening } = backendTarget()
  const start = port === 8080 ? './bin/tarkov-toolbox 或 make dev' : `make dev ARGS="--addr ${address}"`
  const error = `无法连接 Go 服务（${address}）。请在项目根目录运行 ${start}，服务启动后点击“重试”。`
  const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }

  // A stopped backend is an expected state on startup. Check the listener before
  // issuing the first real API request, which must retain its actual HTTP status.
  const devStatus: Plugin = {
    name: 'toolbox-dev-status',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (req.method !== 'GET' || req.url !== '/api/dev-status') return next()
        const ready = await isListening()
        if (res.writableEnded || res.destroyed) return
        res.writeHead(200, headers)
        res.end(JSON.stringify(ready ? { ready } : { ready, error }))
      })
    },
  }

  const backend: ProxyOptions = {
    target: `http://${address}`,
    // Keep the browser's Host so Go can compare it to Origin without Sec-Fetch-Site.
    changeOrigin: false,
    configure(proxy) {
      proxy.on('error', (err, _req, res) => {
        if (!('code' in err) || err.code !== 'ECONNREFUSED') return
        if (!('writeHead' in res) || res.headersSent || res.writableEnded) return
        res.writeHead(502, headers)
        res.end(JSON.stringify({ error }))
      })
    },
  }

  return {
    plugins: [devStatus, UnoCSS(), vue()],
    build: { outDir: '../internal/app/webdist', emptyOutDir: true },
    server: {
      host: '127.0.0.1',
      proxy: { '/api': backend, '/maps': backend },
    },
  }
}

const assets = resolve(import.meta.dirname, '../internal/assets')
const offline: Plugin = {
  name: 'toolbox-static',
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      const path = req.url?.split('?')[0].slice(1)
      if (!path || !/^(maps\/(?:[\w-]+\/)*[\w-]+\.(?:webp|jpg)|data\/[\w-]+\.json)$/.test(path)) return next()
      const stream = createReadStream(resolve(assets, path))
      stream.on('error', () => {
        res.statusCode = 404
        res.end()
      })
      res.setHeader(
        'Content-Type',
        path.endsWith('.json') ? 'application/json' : path.endsWith('.jpg') ? 'image/jpeg' : 'image/webp',
      )
      stream.pipe(res)
    })
  },
  async writeBundle({ dir }) {
    if (!dir) throw new Error('缺少静态输出目录')
    for (const name of ['maps', 'data'])
      await cp(resolve(assets, name), resolve(dir, name), { recursive: true })
    await writeFile(
      resolve(dir, '_headers'),
      `/*
  Referrer-Policy: no-referrer
  X-Content-Type-Options: nosniff
/assets/*
  Cache-Control: public, max-age=31536000, immutable
/maps/*
  Cache-Control: public, max-age=86400
/data/*
  Cache-Control: public, max-age=3600
`,
    )
  },
}

export default defineConfig(({ mode }) => {
  const cloud = mode === 'cf' || (mode !== 'static' && process.env.VITE_STORAGE === 'd1')
  if (!cloud && mode !== 'static' && process.env.VITE_STATIC !== '1' && process.env.VITE_STORAGE !== 'local')
    return goConfig()
  return {
    plugins: [offline, UnoCSS(), vue()],
    define: {
      'import.meta.env.VITE_STORAGE': JSON.stringify(cloud ? 'd1' : 'local'),
      'import.meta.env.VITE_STATIC': JSON.stringify(cloud ? '0' : '1'),
    },
    build: { outDir: 'dist', emptyOutDir: true },
    server: {
      host: '127.0.0.1',
      proxy: cloud ? { '/api': { target: 'http://127.0.0.1:8787', changeOrigin: false } } : undefined,
    },
  }
})
