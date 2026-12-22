CREATE TABLE IF NOT EXISTS telegram_groups (
  department TEXT PRIMARY KEY,
  chat_id TEXT NOT NULL,
  updated_by TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);
