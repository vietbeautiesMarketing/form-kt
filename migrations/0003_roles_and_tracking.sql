ALTER TABLE packing_requests ADD COLUMN tracking_code TEXT NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS user_roles (
  email TEXT PRIMARY KEY,
  role TEXT NOT NULL,
  department TEXT NOT NULL DEFAULT '',
  display_name TEXT NOT NULL DEFAULT '',
  added_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_user_roles_role ON user_roles(role);
CREATE INDEX IF NOT EXISTS idx_user_roles_department ON user_roles(department);

INSERT OR IGNORE INTO user_roles (email, role, department, display_name, added_by, created_at, updated_at)
SELECT LOWER(email), 'admin', '', '', added_by, created_at, created_at FROM admin_users;
