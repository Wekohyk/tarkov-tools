import type { AccountUser, DeviceSession } from '../../web/src/types.ts'
import { accountTTL, passwordHash, randomToken, tokenHash, verifyPassword } from './auth.ts'
import { HTTPError } from './validate.ts'
import { check, text, limits, withDefaults } from '../../web/src/personal.ts'
import { modes, playerProfile } from '../../web/src/types.ts'
import type { Backup, Field, Mode, Personal, Pin, PlayerProfile, Progress } from './types.ts'
import type { backup, settings } from './validate.ts'

// Kept in sync with migrations/0002_accounts.sql by the schema parity test.
const schema = [
  `CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, display_name TEXT NOT NULL,
    password_hash TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
)`,
  `CREATE TABLE IF NOT EXISTS user_sessions (
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE, device_name TEXT NOT NULL, created_at INTEGER NOT NULL,
    last_seen_at INTEGER NOT NULL, expires_at INTEGER NOT NULL
)`,
  `CREATE INDEX IF NOT EXISTS user_sessions_user ON user_sessions(user_id)`,
  `CREATE INDEX IF NOT EXISTS user_sessions_expires ON user_sessions(expires_at)`,
  `CREATE TABLE IF NOT EXISTS user_values (
 user_id TEXT NOT NULL DEFAULT '', mode TEXT NOT NULL, kind TEXT NOT NULL, item_id TEXT NOT NULL,
 value INTEGER NOT NULL, PRIMARY KEY(user_id,mode,kind,item_id)
)`,
  `CREATE TABLE IF NOT EXISTS user_profiles (
 user_id TEXT NOT NULL DEFAULT '', mode TEXT NOT NULL, profile_json TEXT NOT NULL, PRIMARY KEY(user_id,mode)
)`,
  `CREATE TABLE IF NOT EXISTS user_pins (
 id TEXT PRIMARY KEY, user_id TEXT NOT NULL DEFAULT '', map_id TEXT NOT NULL, map_style TEXT NOT NULL,
 layer_id TEXT NOT NULL, u REAL NOT NULL, v REAL NOT NULL, label TEXT NOT NULL, note TEXT NOT NULL,
 color TEXT NOT NULL, created_at INTEGER NOT NULL
)`,
  `CREATE INDEX IF NOT EXISTS user_pins_user ON user_pins(user_id)`,
  `CREATE TABLE IF NOT EXISTS user_kv (
 user_id TEXT NOT NULL DEFAULT '', key TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY(user_id,key)
)`,
]
// SQLite keeps the first user_id in each subquery. The fallback supplies
// the guest ID in v1 and preserves real owners if another isolate upgraded first.
const upgrade = [
  `ALTER TABLE user_values RENAME TO user_values_v1`,
  `ALTER TABLE user_profiles RENAME TO user_profiles_v1`,
  `ALTER TABLE user_pins RENAME TO user_pins_v1`,
  `ALTER TABLE user_kv RENAME TO user_kv_v1`,
  ...schema,
  `INSERT INTO user_values(user_id,mode,kind,item_id,value) SELECT user_id,mode,kind,item_id,value FROM (SELECT *, '' AS user_id FROM user_values_v1)`,
  `DROP TABLE user_values_v1`,
  `INSERT INTO user_profiles(user_id,mode,profile_json) SELECT user_id,mode,profile_json FROM (SELECT *, '' AS user_id FROM user_profiles_v1)`,
  `DROP TABLE user_profiles_v1`,
  `INSERT INTO user_pins(user_id,id,map_id,map_style,layer_id,u,v,label,note,color,created_at) SELECT user_id,id,map_id,map_style,layer_id,u,v,label,note,color,created_at FROM (SELECT *, '' AS user_id FROM user_pins_v1)`,
  `DROP TABLE user_pins_v1`,
  `INSERT INTO user_kv(user_id,key,value) SELECT user_id,key,value FROM (SELECT *, '' AS user_id FROM user_kv_v1)`,
  `DROP TABLE user_kv_v1`,
  `CREATE INDEX IF NOT EXISTS user_pins_user ON user_pins(user_id)`,
]
async function setup(db: D1Database) {
  const columns = async () =>
    (await db.prepare("SELECT name FROM pragma_table_info('user_values')").run<{ name: string }>()).results
  const old = await columns()
  const migrate = old.length && !old.some((c) => c.name === 'user_id')
  try {
    await db.batch((migrate ? upgrade : schema).map((sql) => db.prepare(sql)))
  } catch (error) {
    // A concurrent cold start may have completed the transactional rebuild first.
    if (!migrate || !(await columns()).some((c) => c.name === 'user_id')) throw error
  }
}
const initialized = new WeakMap<D1Database, Promise<void>>()

export function initialize(db: D1Database) {
  let ready = initialized.get(db)
  if (!ready) {
    ready = setup(db).then(
      () => {},
      (error) => {
        initialized.delete(db)
        throw error
      },
    )
    initialized.set(db, ready)
  }
  return ready
}

type ValueRow = { mode: Mode; kind: Field | 'memo_items'; item_id: string; value: number }
type ProfileRow = { mode: Mode; profile_json: string }
type SharedRow = { key: 'memo' | 'settings'; value: string }

function empty(): Personal {
  // IDs are opaque, including valid names such as "__proto__".
  return {
    tasks: Object.create(null),
    levels: Object.create(null),
    inventory: Object.create(null),
    done: Object.create(null),
    memoItems: Object.create(null),
    profile: playerProfile({}),
  }
}

// Keep shared settings, the implied mode and its progress in the same read transaction.
// An omitted filter exports all modes. The empty string selects the last active one.
async function snapshot(db: D1Database, filter?: Mode | '', userId = '') {
  function select(sql: string) {
    sql += ' WHERE user_id=?'
    if (filter === undefined) return db.prepare(sql).bind(userId)
    return db
      .prepare(
        sql +
          ` AND mode = COALESCE(?,
      (SELECT json_extract(value, '$.mode') FROM user_kv WHERE user_id=? AND key='settings'), 'regular')`,
      )
      .bind(userId, filter || null, userId)
  }
  const [values, profiles, pins, shared] = (await db.batch([
    select('SELECT mode, kind, item_id, value FROM user_values'),
    select('SELECT mode, profile_json FROM user_profiles'),
    db
      .prepare(
        `SELECT id, map_id AS mapId, map_style AS mapStyle, layer_id AS layerId,
      u, v, label, note, color, created_at AS createdAt FROM user_pins WHERE user_id=? ORDER BY created_at, id`,
      )
      .bind(userId),
    db.prepare("SELECT key, value FROM user_kv WHERE user_id=? AND key IN ('memo', 'settings')").bind(userId),
  ])) as [D1Result<ValueRow>, D1Result<ProfileRow>, D1Result<Pin>, D1Result<SharedRow>]
  const data: Backup = {
    version: 1,
    modes: { regular: empty(), pve: empty(), 'pvp-season': empty() },
    memo: '',
    pins: pins.results,
    settings: {},
  }
  for (const row of shared.results) {
    if (row.key === 'memo') data.memo = row.value
    else data.settings = JSON.parse(row.value)
  }
  for (const row of profiles.results) data.modes[row.mode].profile = JSON.parse(row.profile_json)
  for (const { mode, kind, item_id, value } of values.results)
    data.modes[mode][kind === 'memo_items' ? 'memoItems' : kind][item_id] = value
  return withDefaults(data)
}

export async function state(db: D1Database, mode?: Mode, userId = ''): Promise<Progress> {
  const { modes, settings, memo, pins } = await snapshot(db, mode ?? '', userId)
  return { ...modes[mode ?? settings.mode ?? 'regular'], settings, memo, pins }
}

export function exportBackup(db: D1Database, userId = '') {
  return snapshot(db, undefined, userId)
}

function profileStatement(db: D1Database, mode: Mode, p: PlayerProfile, userId = '') {
  return db
    .prepare(
      `INSERT INTO user_profiles(user_id,mode, profile_json) VALUES(?,?, ?)
    ON CONFLICT(user_id,mode) DO UPDATE SET profile_json=excluded.profile_json`,
    )
    .bind(userId, mode, JSON.stringify(p))
}

export function saveProfile(db: D1Database, mode: Mode, p: PlayerProfile, userId = '') {
  return profileStatement(db, mode, p, userId).run()
}

function put(db: D1Database, key: string, value: string, userId = '') {
  return db
    .prepare(
      `INSERT INTO user_kv(user_id,key, value) VALUES(?,?, ?)
    ON CONFLICT(user_id,key) DO UPDATE SET value=excluded.value`,
    )
    .bind(userId, key, value)
}

export function saveMemo(db: D1Database, content: string, userId = '') {
  return put(db, 'memo', content, userId).run()
}

export async function saveSettings(db: D1Database, input: Awaited<ReturnType<typeof settings>>, userId = '') {
  const { patch, initial, order } = input
  if (initial) {
    await db
      .prepare(
        `INSERT INTO user_kv(user_id,key, value) VALUES(?,'settings', ?)
      ON CONFLICT(user_id,key) DO NOTHING`,
      )
      .bind(userId, JSON.stringify({ mode: 'regular', ...patch }))
      .run()
    return
  }
  // Merge in SQLite, so two isolates changing different switches never overwrite each other.
  // Fixed-width decimal strings preserve the full unsigned 64-bit range across JSON and SQL.
  const change = JSON.stringify(patch)
  const path = order ? '$."' + order.page + '"' : null
  const revision = order?.revision.toString().padStart(20, '0') ?? null
  const writes = [
    db
      .prepare(
        `INSERT INTO user_kv(user_id,key, value)
      SELECT ?, 'settings', json_patch('{"mode":"regular"}', ?)
      WHERE ? IS NULL OR COALESCE(
        (SELECT json_extract(value, ?) FROM user_kv WHERE user_id=? AND key='settings_revisions'), ''
      ) < ?
      ON CONFLICT(user_id,key) DO UPDATE SET value=json_patch(json_patch('{"mode":"regular"}', CASE WHEN ? THEN json_remove(value,'$.lastActivity') ELSE value END), ?)`,
      )
      .bind(userId, change, path, path, userId, revision, Number(!!patch.lastActivity), change),
  ]
  if (order) {
    writes.push(
      db
        .prepare(
          `INSERT INTO user_kv(user_id,key, value) VALUES(?,'settings_revisions', ?)
        ON CONFLICT(user_id,key) DO UPDATE SET value=json_patch(value, excluded.value)
        WHERE COALESCE(json_extract(value, ?), '') < ?`,
        )
        .bind(userId, JSON.stringify({ [order.page]: revision }), path, revision),
      db
        .prepare(
          `UPDATE user_kv
        SET value=json_remove(value, (SELECT fullkey FROM json_each(user_kv.value) LIMIT 1))
        WHERE user_id=? AND key='settings_revisions' AND (SELECT count(*) FROM json_each(user_kv.value)) > 128`,
        )
        .bind(userId),
    )
  }
  await db.batch(writes)
}

// Expand bounded JSON arrays in SQLite instead of allocating one statement per item.
// Even a large restore stays below D1's per-parameter size and per-query bind limits.
function* chunks(rows: Iterable<unknown>) {
  const encoder = new TextEncoder()
  let items: string[] = []
  let size = 0
  for (const row of rows) {
    const item = JSON.stringify(row)
    const bytes = encoder.encode(item).length + 1
    if (size + bytes > 1_000_000) {
      yield '[' + items.join(',') + ']'
      items = []
      size = 0
    }
    items.push(item)
    size += bytes
  }
  if (items.length) yield '[' + items.join(',') + ']'
}

function valueStatements(
  db: D1Database,
  mode: Mode,
  kind: keyof typeof limits,
  changes: Record<string, number>,
  userId = '',
) {
  const writes = []
  for (const rows of chunks(Object.entries(changes))) {
    writes.push(
      db
        .prepare(
          `INSERT INTO user_values(user_id,mode, kind, item_id, value)
      SELECT ?, ?, ?, json_extract(value, '$[0]'), json_extract(value, '$[1]') FROM json_each(?) WHERE true
      ON CONFLICT(user_id,mode, kind, item_id) DO UPDATE SET value=excluded.value`,
        )
        .bind(userId, mode, kind === 'memoItems' ? 'memo_items' : kind, rows),
    )
  }
  return writes
}

export function saveValues(
  db: D1Database,
  mode: Mode,
  kind: Field,
  changes: Record<string, number>,
  userId = '',
) {
  return db.batch(valueStatements(db, mode, kind, changes, userId))
}

export async function saveMemoItem(
  db: D1Database,
  mode: Mode,
  id: string,
  count: number,
  add: boolean,
  userId = '',
) {
  if (!count) {
    await db
      .prepare("DELETE FROM user_values WHERE user_id=? AND mode=? AND kind='memo_items' AND item_id=?")
      .bind(userId, mode, id)
      .run()
    return
  }
  // Check both limits in the write itself, including concurrent additions on other devices.
  const result = await db
    .prepare(
      `INSERT INTO user_values(user_id,mode, kind, item_id, value)
    SELECT ?, ?, 'memo_items', ?, ?
    WHERE EXISTS(SELECT 1 FROM user_values WHERE user_id=? AND mode=? AND kind='memo_items' AND item_id=?)
       OR (SELECT count(*) FROM user_values WHERE user_id=? AND mode=? AND kind='memo_items') < 100
    ON CONFLICT(user_id,mode, kind, item_id) DO UPDATE SET value=excluded.value + ? * value
    WHERE excluded.value + ? * value <= 9999`,
    )
    .bind(userId, mode, id, count, userId, mode, id, userId, mode, Number(add), Number(add))
    .run()
  check(result.meta.changes, '备忘物品最多 100 种，每种 1–9999 件')
}

function insertPins(db: D1Database, pins: Pin[], userId = '') {
  const writes = []
  for (const rows of chunks(pins)) {
    writes.push(
      db
        .prepare(
          `INSERT INTO user_pins(user_id,id, map_id, map_style, layer_id, u, v, label, note, color, created_at)
      SELECT ?, CASE WHEN EXISTS(SELECT 1 FROM user_pins WHERE id=json_extract(value,'$.id'))
 THEN lower(hex(randomblob(16))) ELSE json_extract(value, '$.id') END, json_extract(value, '$.mapId'), json_extract(value, '$.mapStyle'),
        json_extract(value, '$.layerId'), json_extract(value, '$.u'), json_extract(value, '$.v'),
        json_extract(value, '$.label'), json_extract(value, '$.note'), json_extract(value, '$.color'),
        json_extract(value, '$.createdAt') FROM json_each(?)`,
        )
        .bind(userId, rows),
    )
  }
  return writes
}

export function addPin(db: D1Database, pin: Pin, userId = '') {
  return insertPins(db, [pin], userId)[0].run()
}

export async function editPin(
  db: D1Database,
  id: string,
  p: Pick<Pin, 'label' | 'note' | 'color'>,
  userId = '',
) {
  const result = await db
    .prepare('UPDATE user_pins SET label=?, note=?, color=? WHERE id=? AND user_id=?')
    .bind(p.label, p.note, p.color, id, userId)
    .run()
  return result.meta.changes > 0
}

export function deletePin(db: D1Database, id: string, userId = '') {
  return db.prepare('DELETE FROM user_pins WHERE id=? AND user_id=?').bind(id, userId).run()
}

export async function importBackup(db: D1Database, input: Awaited<ReturnType<typeof backup>>, userId = '') {
  const { data, keepSettings } = input
  const writes = [
    db.prepare('DELETE FROM user_values WHERE user_id=?').bind(userId),
    db.prepare('DELETE FROM user_profiles WHERE user_id=?').bind(userId),
    db.prepare('DELETE FROM user_pins WHERE user_id=?').bind(userId),
    put(db, 'memo', data.memo, userId),
  ]
  if (!keepSettings) writes.push(put(db, 'settings', JSON.stringify(data.settings), userId))
  for (const mode of Object.keys(modes) as Mode[]) {
    const p = data.modes[mode]
    writes.push(profileStatement(db, mode, p.profile!, userId))
    for (const kind of Object.keys(limits) as (keyof typeof limits)[])
      writes.push(...valueStatements(db, mode, kind, p[kind], userId))
  }
  writes.push(...insertPins(db, data.pins, userId))
  await db.batch(writes)
}

export async function createUser(db: D1Database, username: string, displayName: string, password: string) {
  const name = displayName.trim() || username.trim()
  username = username.trim().toLowerCase()
  check(/^[a-z0-9][a-z0-9._-]{2,31}$/.test(username) && text(name, 32) && validPassword(password))
  const user = { id: crypto.randomUUID(), username, displayName: name, createdAt: Date.now() }
  const result = await db
    .prepare(
      'INSERT INTO users(id,username,display_name,password_hash,created_at,updated_at) VALUES(?,?,?,?,?,?) ON CONFLICT(username) DO NOTHING',
    )
    .bind(user.id, username, name, await passwordHash(password), user.createdAt, user.createdAt)
    .run()
  if (!result.meta.changes) throw new HTTPError(409, '用户名已被使用')
  return user
}
function validPassword(p: string) {
  return text(p, 128) && [...p].length >= 6
}
const invalidCredentials = () => new HTTPError(401, '用户名或密码不正确')
export async function authenticateUser(
  db: D1Database,
  username: string,
  password: string,
): Promise<AccountUser> {
  const row = (
    await db
      .prepare(
        'SELECT id,username,display_name AS displayName,created_at AS createdAt,password_hash FROM users WHERE username=?',
      )
      .bind(username.trim().toLowerCase())
      .run<AccountUser & { password_hash: string }>()
  ).results[0]
  if (!(await verifyPassword(password, row?.password_hash)) || !row) throw invalidCredentials()
  return { id: row.id, username: row.username, displayName: row.displayName, createdAt: row.createdAt }
}
export async function updatePassword(
  db: D1Database,
  userId: string,
  current: string,
  next: string,
  keep: string,
) {
  const old = (
    await db
      .prepare('SELECT password_hash FROM users WHERE id=?')
      .bind(userId)
      .run<{ password_hash: string }>()
  ).results[0]?.password_hash
  if (!(await verifyPassword(current, old))) throw invalidCredentials()
  check(validPassword(next))
  const hash = await passwordHash(next)
  const [result] = await db.batch([
    db
      .prepare('UPDATE users SET password_hash=?,updated_at=? WHERE id=? AND password_hash=?')
      .bind(hash, Date.now(), userId, old),
    db
      .prepare(
        'DELETE FROM user_sessions WHERE user_id=? AND id<>? AND EXISTS(SELECT 1 FROM users WHERE id=? AND password_hash=?)',
      )
      .bind(userId, keep, userId, hash),
  ])
  if (!result.meta.changes) throw invalidCredentials()
}
export async function createSession(db: D1Database, userId: string, deviceName: string, ttl = accountTTL) {
  deviceName = deviceName.trim() || '浏览器'
  check(text(deviceName, 80))
  const now = Date.now(),
    rawToken = randomToken()
  const session: DeviceSession = {
    id: crypto.randomUUID(),
    deviceName,
    createdAt: now,
    lastSeenAt: now,
    expiresAt: now + ttl * 1000,
    current: true,
  }
  await db.batch([
    db.prepare('DELETE FROM user_sessions WHERE user_id=? AND expires_at<=?').bind(userId, now),
    db
      .prepare(
        'INSERT INTO user_sessions(id,user_id,token_hash,device_name,created_at,last_seen_at,expires_at) VALUES(?,?,?,?,?,?,?)',
      )
      .bind(session.id, userId, await tokenHash(rawToken), deviceName, now, now, session.expiresAt),
  ])
  return { session, rawToken }
}
const sessionFields =
  's.id,s.device_name AS deviceName,s.created_at AS createdAt,s.last_seen_at AS lastSeenAt,s.expires_at AS expiresAt'
export async function resolveSession(db: D1Database, raw: string) {
  const now = Date.now()
  const row = (
    await db
      .prepare(
        `SELECT ${sessionFields},u.id AS uid,u.username,u.display_name AS displayName,u.created_at AS registered
 FROM user_sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>?`,
      )
      .bind(await tokenHash(raw), now)
      .run<
        Omit<DeviceSession, 'current'> & {
          uid: string
          username: string
          displayName: string
          registered: number
        }
      >()
  ).results[0]
  if (!row) return null
  const { uid, username, displayName, registered, ...session } = row
  if (now - session.lastSeenAt > 60000) {
    await db
      .prepare('UPDATE user_sessions SET last_seen_at=? WHERE id=? AND last_seen_at<?')
      .bind(now, session.id, now - 60000)
      .run()
    session.lastSeenAt = now
  }
  return {
    user: { id: uid, username, displayName, createdAt: registered },
    session: { ...session, current: true },
  }
}
export async function listSessions(db: D1Database, userId: string, current: string) {
  return (
    await db
      .prepare(
        `SELECT ${sessionFields} FROM user_sessions s WHERE user_id=? AND expires_at>? ORDER BY last_seen_at DESC`,
      )
      .bind(userId, Date.now())
      .run<DeviceSession>()
  ).results.map((s) => ({ ...s, current: s.id === current }))
}
export async function revokeSession(db: D1Database, userId: string, id: string) {
  return (
    (await db.prepare('DELETE FROM user_sessions WHERE user_id=? AND id=?').bind(userId, id).run()).meta
      .changes > 0
  )
}
export async function revokeSessionByToken(db: D1Database, raw: string) {
  await db
    .prepare('DELETE FROM user_sessions WHERE token_hash=?')
    .bind(await tokenHash(raw))
    .run()
}
export async function hasLegacyData(db: D1Database) {
  const row = await db
    .prepare(
      `SELECT
 EXISTS(SELECT 1 FROM user_values WHERE user_id='') OR EXISTS(SELECT 1 FROM user_pins WHERE user_id='')
 OR EXISTS(SELECT 1 FROM user_kv WHERE user_id='' AND key='memo' AND value<>'')
 OR EXISTS(SELECT 1 FROM user_kv WHERE user_id='' AND key='settings' AND (json_remove(value,'$.mode')<>'{}' OR json_extract(value,'$.mode')<>'regular'))
 OR EXISTS(SELECT 1 FROM user_profiles WHERE user_id='' AND (json_extract(profile_json,'$.level')<>1 OR json_extract(profile_json,'$.faction')<>'USEC'
 OR json_extract(profile_json,'$.edition')<>'standard' OR json_extract(profile_json,'$.prestige')<>0 OR json_extract(profile_json,'$.repOverrides')<>'{}')) AS present`,
    )
    .run<{ present: number }>()
  return Boolean(row.results[0].present)
}
export async function claimLegacyData(db: D1Database, userId: string) {
  check(userId)
  // Copy directly in one batch so no concurrent guest write can split the snapshot.
  await db.batch([
    ...['user_values', 'user_profiles', 'user_pins'].map((table) =>
      db.prepare('DELETE FROM ' + table + ' WHERE user_id=?').bind(userId),
    ),
    db.prepare("DELETE FROM user_kv WHERE user_id=? AND key IN ('memo','settings')").bind(userId),
    db
      .prepare("INSERT INTO user_values SELECT ?,mode,kind,item_id,value FROM user_values WHERE user_id=''")
      .bind(userId),
    db
      .prepare("INSERT INTO user_profiles SELECT ?,mode,profile_json FROM user_profiles WHERE user_id=''")
      .bind(userId),
    db
      .prepare(
        "INSERT INTO user_pins SELECT lower(hex(randomblob(16))),?,map_id,map_style,layer_id,u,v,label,note,color,created_at FROM user_pins WHERE user_id=''",
      )
      .bind(userId),
    db
      .prepare(
        "INSERT INTO user_kv SELECT ?,key,value FROM user_kv WHERE user_id='' AND key IN ('memo','settings')",
      )
      .bind(userId),
  ])
}
