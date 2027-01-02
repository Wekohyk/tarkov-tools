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

export const accountTTL = 2592000
export function accountCookie(url: URL, raw = '') {
  return (
    'toolbox_user=' +
    raw +
    '; Path=/api/; HttpOnly; SameSite=Strict; Max-Age=' +
    (raw ? accountTTL : 0) +
    (url.protocol === 'https:' ? '; Secure' : '')
  )
}
export function accountToken(request: Request) {
  return request.headers.get('Cookie')?.match(/(?:^|;\s*)toolbox_user=([^;]+)/)?.[1]
}
function hex(bytes: ArrayBuffer) {
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('')
}
export async function tokenHash(raw: string) {
  return hex(await digest(raw))
}
export function randomToken() {
  return hex(crypto.getRandomValues(new Uint8Array(32)).buffer)
}
export async function passwordHash(
  password: string,
  salt = hex(crypto.getRandomValues(new Uint8Array(16)).buffer),
) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      iterations: 100000,
      salt: Uint8Array.from(salt.match(/../g)!, (b) => parseInt(b, 16)),
    },
    key,
    256,
  )
  return ['pbkdf2_sha256', '100000', salt, hex(bits)].join('$')
}
export async function verifyPassword(password: string, stored = '') {
  const salt = stored.split('$')[2]
  return matches(stored, await passwordHash(password, /^[a-f0-9]{32}$/.test(salt) ? salt : '0'.repeat(32)))
}
