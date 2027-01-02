ALTER TABLE user_values RENAME TO user_values_v1;
ALTER TABLE user_profiles RENAME TO user_profiles_v1;
ALTER TABLE user_pins RENAME TO user_pins_v1;
ALTER TABLE user_kv RENAME TO user_kv_v1;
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
CREATE TABLE IF NOT EXISTS user_values (
 user_id TEXT NOT NULL DEFAULT '', mode TEXT NOT NULL, kind TEXT NOT NULL, item_id TEXT NOT NULL,
 value INTEGER NOT NULL, PRIMARY KEY(user_id,mode,kind,item_id)
);
CREATE TABLE IF NOT EXISTS user_profiles (
 user_id TEXT NOT NULL DEFAULT '', mode TEXT NOT NULL, profile_json TEXT NOT NULL, PRIMARY KEY(user_id,mode)
);
CREATE TABLE IF NOT EXISTS user_pins (
 id TEXT PRIMARY KEY, user_id TEXT NOT NULL DEFAULT '', map_id TEXT NOT NULL, map_style TEXT NOT NULL,
 layer_id TEXT NOT NULL, u REAL NOT NULL, v REAL NOT NULL, label TEXT NOT NULL, note TEXT NOT NULL,
 color TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS user_kv (
 user_id TEXT NOT NULL DEFAULT '', key TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY(user_id,key)
);
-- SELECT * keeps an existing user_id first if runtime initialization already
-- upgraded this database. On v1 the fallback assigns the shared guest scope.
INSERT INTO user_values(user_id,mode,kind,item_id,value) SELECT user_id,mode,kind,item_id,value FROM (SELECT *, '' AS user_id FROM user_values_v1);
DROP TABLE user_values_v1;
INSERT INTO user_profiles(user_id,mode,profile_json) SELECT user_id,mode,profile_json FROM (SELECT *, '' AS user_id FROM user_profiles_v1);
DROP TABLE user_profiles_v1;
INSERT INTO user_pins(user_id,id,map_id,map_style,layer_id,u,v,label,note,color,created_at) SELECT user_id,id,map_id,map_style,layer_id,u,v,label,note,color,created_at FROM (SELECT *, '' AS user_id FROM user_pins_v1);
DROP TABLE user_pins_v1;
INSERT INTO user_kv(user_id,key,value) SELECT user_id,key,value FROM (SELECT *, '' AS user_id FROM user_kv_v1);
DROP TABLE user_kv_v1;
CREATE INDEX IF NOT EXISTS user_pins_user ON user_pins(user_id);
