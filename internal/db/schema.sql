CREATE TABLE IF NOT EXISTS api_cache (
    cache_key TEXT PRIMARY KEY, etag TEXT NOT NULL, payload BLOB NOT NULL, updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS wiki_guide_cache (
    mode TEXT NOT NULL, task_id TEXT NOT NULL, payload BLOB NOT NULL, updated_at INTEGER NOT NULL,
    PRIMARY KEY(mode, task_id)
);
CREATE TABLE IF NOT EXISTS wiki_image_cache (
    url TEXT PRIMARY KEY, media_type TEXT NOT NULL, payload BLOB NOT NULL, updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS wiki_image_updated ON wiki_image_cache(updated_at);
CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, display_name TEXT NOT NULL,
    password_hash TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS user_sessions (
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE, device_name TEXT NOT NULL, created_at INTEGER NOT NULL,
    last_seen_at INTEGER NOT NULL, expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS user_sessions_user ON user_sessions(user_id);
CREATE INDEX IF NOT EXISTS user_sessions_expires ON user_sessions(expires_at);
CREATE TABLE IF NOT EXISTS task_progress (
    user_id TEXT NOT NULL DEFAULT '', mode TEXT NOT NULL, task_id TEXT NOT NULL, status INTEGER NOT NULL CHECK(status BETWEEN 0 AND 3),
    updated_at INTEGER NOT NULL, PRIMARY KEY(user_id, mode, task_id)
);
CREATE TABLE IF NOT EXISTS player_profile (
    user_id TEXT NOT NULL DEFAULT '', mode TEXT NOT NULL,
    level INTEGER NOT NULL DEFAULT 1 CHECK(level BETWEEN 1 AND 79),
    faction TEXT NOT NULL DEFAULT 'USEC' CHECK(faction IN ('USEC','BEAR')),
    edition TEXT NOT NULL DEFAULT 'standard' CHECK(edition IN ('standard','left-behind','prepare-for-escape','eod','unheard')),
    prestige INTEGER NOT NULL DEFAULT 0 CHECK(prestige BETWEEN 0 AND 10),
    rep_overrides TEXT NOT NULL DEFAULT '{}',
    updated_at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(user_id, mode)
);
CREATE TABLE IF NOT EXISTS hideout_levels (
    user_id TEXT NOT NULL DEFAULT '', mode TEXT NOT NULL, station_id TEXT NOT NULL, level INTEGER NOT NULL CHECK(level BETWEEN 0 AND 100),
    updated_at INTEGER NOT NULL, PRIMARY KEY(user_id, mode, station_id)
);
CREATE TABLE IF NOT EXISTS item_inventory (
    user_id TEXT NOT NULL DEFAULT '', mode TEXT NOT NULL, item_id TEXT NOT NULL, owned_count INTEGER NOT NULL CHECK(owned_count BETWEEN 0 AND 2147483647),
    updated_at INTEGER NOT NULL, PRIMARY KEY(user_id, mode, item_id)
);
CREATE TABLE IF NOT EXISTS checklist_done (
    user_id TEXT NOT NULL DEFAULT '', mode TEXT NOT NULL, source_key TEXT NOT NULL, completed INTEGER NOT NULL CHECK(completed IN (0,1)),
    updated_at INTEGER NOT NULL, PRIMARY KEY(user_id, mode, source_key)
);
CREATE TABLE IF NOT EXISTS memo_text (
    user_id TEXT NOT NULL DEFAULT '' PRIMARY KEY, content TEXT NOT NULL CHECK(length(content)<=4000), updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS memo_items (
    user_id TEXT NOT NULL DEFAULT '', mode TEXT NOT NULL, item_id TEXT NOT NULL, count INTEGER NOT NULL CHECK(count BETWEEN 1 AND 9999),
    updated_at INTEGER NOT NULL, PRIMARY KEY(user_id, mode, item_id)
);
CREATE TABLE IF NOT EXISTS custom_map_pins (
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL DEFAULT '', map_id TEXT NOT NULL, layer_id TEXT NOT NULL,
    map_style TEXT NOT NULL CHECK(map_style IN ('2d','satellite','3d')),
    u REAL NOT NULL CHECK(u BETWEEN 0 AND 1), v REAL NOT NULL CHECK(v BETWEEN 0 AND 1),
    label TEXT NOT NULL, note TEXT NOT NULL, color TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (user_id TEXT NOT NULL DEFAULT '', key TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY(user_id,key));
