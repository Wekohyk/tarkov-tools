CREATE TABLE IF NOT EXISTS user_values (
  mode TEXT NOT NULL,
  kind TEXT NOT NULL,
  item_id TEXT NOT NULL,
  value INTEGER NOT NULL,
  PRIMARY KEY (mode, kind, item_id)
);

CREATE TABLE IF NOT EXISTS user_profiles (
  mode TEXT PRIMARY KEY,
  profile_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS user_pins (
  id TEXT PRIMARY KEY,
  map_id TEXT NOT NULL,
  map_style TEXT NOT NULL,
  layer_id TEXT NOT NULL,
  u REAL NOT NULL,
  v REAL NOT NULL,
  label TEXT NOT NULL,
  note TEXT NOT NULL,
  color TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS user_kv (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
