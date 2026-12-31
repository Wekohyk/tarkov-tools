import { check, limits, withDefaults } from '../../web/src/personal.ts'
import { modes, playerProfile } from '../../web/src/types.ts'
import type { Backup, Field, Mode, Personal, Pin, PlayerProfile, Progress } from './types.ts'
import type { backup, settings } from './validate.ts'

// Mirrored by migrations/0001_init.sql. Tests compare the resulting SQLite schemas.
const schema = [
  `CREATE TABLE IF NOT EXISTS user_values (
    mode TEXT NOT NULL, kind TEXT NOT NULL, item_id TEXT NOT NULL, value INTEGER NOT NULL,
    PRIMARY KEY (mode, kind, item_id)
  )`,
  `CREATE TABLE IF NOT EXISTS user_profiles (
    mode TEXT PRIMARY KEY, profile_json TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS user_pins (
    id TEXT PRIMARY KEY, map_id TEXT NOT NULL, map_style TEXT NOT NULL, layer_id TEXT NOT NULL,
    u REAL NOT NULL, v REAL NOT NULL, label TEXT NOT NULL, note TEXT NOT NULL, color TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS user_kv (
    key TEXT PRIMARY KEY, value TEXT NOT NULL
  )`,
]
const initialized = new WeakMap<D1Database, Promise<void>>()

export function initialize(db: D1Database) {
  let ready = initialized.get(db)
  if (!ready) {
    ready = db.batch(schema.map((sql) => db.prepare(sql))).then(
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
async function snapshot(db: D1Database, filter?: Mode | '') {
  function select(sql: string) {
    if (filter === undefined) return db.prepare(sql)
    return db
      .prepare(
        sql +
          ` WHERE mode = COALESCE(?,
      (SELECT json_extract(value, '$.mode') FROM user_kv WHERE key='settings'), 'regular')`,
      )
      .bind(filter || null)
  }
  const [values, profiles, pins, shared] = (await db.batch([
    select('SELECT mode, kind, item_id, value FROM user_values'),
    select('SELECT mode, profile_json FROM user_profiles'),
    db.prepare(`SELECT id, map_id AS mapId, map_style AS mapStyle, layer_id AS layerId,
      u, v, label, note, color, created_at AS createdAt FROM user_pins ORDER BY created_at, id`),
    db.prepare("SELECT key, value FROM user_kv WHERE key IN ('memo', 'settings')"),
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

export async function state(db: D1Database, mode?: Mode): Promise<Progress> {
  const { modes, settings, memo, pins } = await snapshot(db, mode ?? '')
  return { ...modes[mode ?? settings.mode ?? 'regular'], settings, memo, pins }
}

export function exportBackup(db: D1Database) {
  return snapshot(db)
}

function profileStatement(db: D1Database, mode: Mode, p: PlayerProfile) {
  return db
    .prepare(
      `INSERT INTO user_profiles(mode, profile_json) VALUES(?, ?)
    ON CONFLICT(mode) DO UPDATE SET profile_json=excluded.profile_json`,
    )
    .bind(mode, JSON.stringify(p))
}

export function saveProfile(db: D1Database, mode: Mode, p: PlayerProfile) {
  return profileStatement(db, mode, p).run()
}

function put(db: D1Database, key: string, value: string) {
  return db
    .prepare(
      `INSERT INTO user_kv(key, value) VALUES(?, ?)
    ON CONFLICT(key) DO UPDATE SET value=excluded.value`,
    )
    .bind(key, value)
}

export function saveMemo(db: D1Database, content: string) {
  return put(db, 'memo', content).run()
}

export async function saveSettings(db: D1Database, input: Awaited<ReturnType<typeof settings>>) {
  const { patch, initial, order } = input
  if (initial) {
    await db
      .prepare(
        `INSERT INTO user_kv(key, value) VALUES('settings', ?)
      ON CONFLICT(key) DO NOTHING`,
      )
      .bind(JSON.stringify({ mode: 'regular', ...patch }))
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
        `INSERT INTO user_kv(key, value)
      SELECT 'settings', json_patch('{"mode":"regular"}', ?)
      WHERE ? IS NULL OR COALESCE(
        (SELECT json_extract(value, ?) FROM user_kv WHERE key='settings_revisions'), ''
      ) < ?
      ON CONFLICT(key) DO UPDATE SET value=json_patch(json_patch('{"mode":"regular"}', value), ?)`,
      )
      .bind(change, path, path, revision, change),
  ]
  if (order) {
    writes.push(
      db
        .prepare(
          `INSERT INTO user_kv(key, value) VALUES('settings_revisions', ?)
        ON CONFLICT(key) DO UPDATE SET value=json_patch(value, excluded.value)
        WHERE COALESCE(json_extract(value, ?), '') < ?`,
        )
        .bind(JSON.stringify({ [order.page]: revision }), path, revision),
      db.prepare(`UPDATE user_kv
        SET value=json_remove(value, (SELECT fullkey FROM json_each(user_kv.value) LIMIT 1))
        WHERE key='settings_revisions' AND (SELECT count(*) FROM json_each(user_kv.value)) > 128`),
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
) {
  const writes = []
  for (const rows of chunks(Object.entries(changes))) {
    writes.push(
      db
        .prepare(
          `INSERT INTO user_values(mode, kind, item_id, value)
      SELECT ?, ?, json_extract(value, '$[0]'), json_extract(value, '$[1]') FROM json_each(?) WHERE true
      ON CONFLICT(mode, kind, item_id) DO UPDATE SET value=excluded.value`,
        )
        .bind(mode, kind === 'memoItems' ? 'memo_items' : kind, rows),
    )
  }
  return writes
}

export function saveValues(db: D1Database, mode: Mode, kind: Field, changes: Record<string, number>) {
  return db.batch(valueStatements(db, mode, kind, changes))
}

export async function saveMemoItem(db: D1Database, mode: Mode, id: string, count: number, add: boolean) {
  if (!count) {
    await db
      .prepare("DELETE FROM user_values WHERE mode=? AND kind='memo_items' AND item_id=?")
      .bind(mode, id)
      .run()
    return
  }
  // Check both limits in the write itself, including concurrent additions on other devices.
  const result = await db
    .prepare(
      `INSERT INTO user_values(mode, kind, item_id, value)
    SELECT ?, 'memo_items', ?, ?
    WHERE EXISTS(SELECT 1 FROM user_values WHERE mode=? AND kind='memo_items' AND item_id=?)
       OR (SELECT count(*) FROM user_values WHERE mode=? AND kind='memo_items') < 100
    ON CONFLICT(mode, kind, item_id) DO UPDATE SET value=excluded.value + ? * value
    WHERE excluded.value + ? * value <= 9999`,
    )
    .bind(mode, id, count, mode, id, mode, Number(add), Number(add))
    .run()
  check(result.meta.changes, '备忘物品最多 100 种，每种 1–9999 件')
}

function insertPins(db: D1Database, pins: Pin[]) {
  const writes = []
  for (const rows of chunks(pins)) {
    writes.push(
      db
        .prepare(
          `INSERT INTO user_pins(id, map_id, map_style, layer_id, u, v, label, note, color, created_at)
      SELECT json_extract(value, '$.id'), json_extract(value, '$.mapId'), json_extract(value, '$.mapStyle'),
        json_extract(value, '$.layerId'), json_extract(value, '$.u'), json_extract(value, '$.v'),
        json_extract(value, '$.label'), json_extract(value, '$.note'), json_extract(value, '$.color'),
        json_extract(value, '$.createdAt') FROM json_each(?)`,
        )
        .bind(rows),
    )
  }
  return writes
}

export function addPin(db: D1Database, pin: Pin) {
  return insertPins(db, [pin])[0].run()
}

export async function editPin(db: D1Database, id: string, p: Pick<Pin, 'label' | 'note' | 'color'>) {
  const result = await db
    .prepare('UPDATE user_pins SET label=?, note=?, color=? WHERE id=?')
    .bind(p.label, p.note, p.color, id)
    .run()
  return result.meta.changes > 0
}

export function deletePin(db: D1Database, id: string) {
  return db.prepare('DELETE FROM user_pins WHERE id=?').bind(id).run()
}

export async function importBackup(db: D1Database, input: Awaited<ReturnType<typeof backup>>) {
  const { data, keepSettings } = input
  const writes = [
    db.prepare('DELETE FROM user_values'),
    db.prepare('DELETE FROM user_profiles'),
    db.prepare('DELETE FROM user_pins'),
    put(db, 'memo', data.memo),
  ]
  if (!keepSettings) writes.push(put(db, 'settings', JSON.stringify(data.settings)))
  for (const mode of Object.keys(modes) as Mode[]) {
    const p = data.modes[mode]
    writes.push(profileStatement(db, mode, p.profile!))
    for (const kind of Object.keys(limits) as (keyof typeof limits)[])
      writes.push(...valueStatements(db, mode, kind, p[kind]))
  }
  writes.push(...insertPins(db, data.pins))
  await db.batch(writes)
}
