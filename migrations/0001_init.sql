CREATE TABLE IF NOT EXISTS packing_requests (
  id TEXT PRIMARY KEY,
  request_code TEXT NOT NULL,
  requester_name TEXT NOT NULL,
  department TEXT NOT NULL,
  customer_name TEXT NOT NULL,
  customer_phone TEXT NOT NULL,
  shipping_address TEXT NOT NULL,
  items_text TEXT NOT NULL,
  cod_amount INTEGER NOT NULL DEFAULT 0,
  desired_delivery_date TEXT NOT NULL,
  note_text TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',
  admin_note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_requests_created_at ON packing_requests(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_requests_status ON packing_requests(status);
CREATE INDEX IF NOT EXISTS idx_requests_department ON packing_requests(department);
CREATE INDEX IF NOT EXISTS idx_requests_delivery_date ON packing_requests(desired_delivery_date);

CREATE TABLE IF NOT EXISTS request_attachments (
  id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL,
  r2_key TEXT NOT NULL UNIQUE,
  file_name TEXT NOT NULL,
  content_type TEXT NOT NULL,
  file_size INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (request_id) REFERENCES packing_requests(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_attachments_request_id ON request_attachments(request_id);
