ALTER TABLE packing_requests ADD COLUMN items_json TEXT NOT NULL DEFAULT '';
ALTER TABLE packing_requests ADD COLUMN shipping_fee INTEGER;
ALTER TABLE request_attachments ADD COLUMN kind TEXT NOT NULL DEFAULT '';
CREATE INDEX IF NOT EXISTS idx_requests_updated_at ON packing_requests(updated_at);
