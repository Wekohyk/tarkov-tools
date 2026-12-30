import { defineConfig, type Plugin, type ProxyOptions } from 'vite'
import vue from '@vitejs/plugin-vue'
import UnoCSS from 'unocss/vite'
import { backendTarget } from './scripts/backend.ts'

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

export default defineConfig({
  plugins: [devStatus, UnoCSS(), vue()],
  build: { outDir: '../internal/app/webdist', emptyOutDir: true },
  server: {
    host: '127.0.0.1',
    proxy: { '/api': backend, '/maps': backend },
  },
})
