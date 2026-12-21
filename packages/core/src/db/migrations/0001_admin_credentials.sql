CREATE TABLE IF NOT EXISTS admin_credentials (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  updated_at INTEGER NOT NULL DEFAULT (unixepoch('ms'))
);
