import { createConnection } from 'node:net'

export function backendTarget() {
  const host = '127.0.0.1'
  const port = Number(process.env.TOOLBOX_PORT || 8080)
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error('TOOLBOX_PORT 必须为 1–65535 的端口号')

  function isListening() {
    return new Promise<boolean>((resolve) => {
      const socket = createConnection({ host, port })
      function finish(ready: boolean) {
        socket.destroy()
        resolve(ready)
      }
      socket.once('connect', () => finish(true))
      socket.once('error', () => finish(false))
      socket.setTimeout(1500, () => finish(false))
    })
  }

  return { port, address: `${host}:${port}`, isListening }
}
