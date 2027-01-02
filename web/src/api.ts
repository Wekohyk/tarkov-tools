const storage = import.meta.env?.VITE_STORAGE
export const storageMode: 'go' | 'local' | 'd1' =
  storage === 'd1' ? 'd1' : storage === 'local' || import.meta.env?.VITE_STATIC === '1' ? 'local' : 'go'
export const isStatic = storageMode === 'local'
export const isCloudD1 = storageMode === 'd1'

export type RequestOptions = {
  method?: string
  body?: unknown
  signal?: AbortSignal
  keepalive?: boolean
  headers?: Record<string, string>
}

export async function checkDevServer(signal: AbortSignal) {
  const status = await request<{ ready: boolean; error?: string }>('dev-status', { signal })
  if (!status.ready) throw new Error(status.error || '无法连接 Go 服务，请启动后重试')
}

export async function request<T = void>(path: string, options: RequestOptions = {}): Promise<T> {
  if (isStatic || isCloudD1) {
    const { staticRequest } = await import('./static/index.ts')
    return staticRequest(path, options, isCloudD1 ? httpRequest : undefined) as Promise<T>
  }
  return httpRequest<T>(path, options)
}

async function httpRequest<T>(path: string, options: RequestOptions): Promise<T> {
  const { method = 'GET', body, signal, keepalive } = options
  const url = '/api/' + path
  const endpoint = method + ' ' + url.split('?')[0]
  const response = await fetch(url, {
    method,
    signal,
    keepalive,
    headers: { ...(body !== undefined && { 'Content-Type': 'application/json' }), ...options.headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).catch((e) => {
    if (signal?.aborted) throw e
    throw new Error(`无法连接工具箱，请确认服务已启动且地址正确（${endpoint}）`)
  })
  if (!response.ok) {
    // Account credential errors must leave the independent server gate unlocked.
    const gate = response.headers.get('X-Toolbox-Gate') === 'required'
    const form = ['auth/login', 'auth/account-login', 'auth/register', 'auth/password'].includes(
      path.split('?')[0],
    )
    if (response.status === 401 && !form && (gate || !path.startsWith('auth/') || path === 'auth/logout'))
      window.dispatchEvent(new Event('session-expired'))
    const message = await response.json().catch(() => null)
    const hint = response.status === 403 ? '请从工具箱服务地址重新打开页面' : '请检查工具箱服务和代理端口'
    throw new Error(`${message?.error || hint}（HTTP ${response.status} · ${endpoint}）`)
  }
  if (response.status === 204) return undefined as T
  return response.json().catch((e) => {
    if (signal?.aborted) throw e
    throw new Error(`工具箱响应不完整或格式有误，请检查服务地址后重试（${endpoint}）`)
  })
}

export function message(e: unknown) {
  return e instanceof Error ? e.message : '操作失败，请重试'
}
