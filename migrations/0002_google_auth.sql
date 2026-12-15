ALTER TABLE packing_requests ADD COLUMN created_by_email TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_requests_created_by_email ON packing_requests(created_by_email);

CREATE TABLE IF NOT EXISTS admin_users (
  email TEXT PRIMARY KEY,
  added_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
