const encoder = new TextEncoder()
const lifetime = 24 * 60 * 60

function digest(token: string) {
  return crypto.subtle.digest('SHA-256', encoder.encode(token))
}

export async function matches(token: string, provided: string) {
  const [expected, input] = await Promise.all([digest(token), digest(provided)])
  if (crypto.subtle.timingSafeEqual) return crypto.subtle.timingSafeEqual(expected, input)
  // Node's Web Crypto lacks the Workers extension. Always compare all 32 digest bytes.
  const a = new Uint8Array(expected)
  const b = new Uint8Array(input)
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i]
  return diff === 0
}

async function sessionKey(token: string) {
  return crypto.subtle.importKey('raw', await digest(token), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
    'verify',
  ])
}

function payload(origin: string, value: string) {
  return encoder.encode('toolbox_session\n' + origin + '\n' + value)
}

export async function authorized(request: Request, url: URL, token: string) {
  const header = request.headers.get('X-Access-Token')
  if (header && (await matches(token, header))) return true
  const cookie = request.headers.get('Cookie') ?? ''
  const session = cookie.match(/(?:^|;\s*)toolbox_session=((\d{1,12})\.[a-f0-9-]{36})\.([a-f0-9]{64})(?:;|$)/)
  if (!session || Number(session[2]) <= Math.floor(Date.now() / 1000)) return false
  const signature = Uint8Array.from(session[3].match(/../g)!, (byte) => parseInt(byte, 16))
  return crypto.subtle.verify('HMAC', await sessionKey(token), signature, payload(url.origin, session[1]))
}

export async function sessionCookie(url: URL, token?: string) {
  let value = ''
  if (token) {
    const data = Math.floor(Date.now() / 1000) + lifetime + '.' + crypto.randomUUID()
    const signature = await crypto.subtle.sign('HMAC', await sessionKey(token), payload(url.origin, data))
    value =
      data + '.' + Array.from(new Uint8Array(signature), (b) => b.toString(16).padStart(2, '0')).join('')
  }
  return (
    'toolbox_session=' +
    value +
    '; Path=/api/; HttpOnly; SameSite=Strict; Max-Age=' +
    (token ? lifetime : 0) +
    (url.protocol === 'https:' ? '; Secure' : '')
  )
}
