ALTER TABLE packing_requests ADD COLUMN shipping_carrier TEXT NOT NULL DEFAULT '';

UPDATE packing_requests
SET shipping_carrier = CASE
  WHEN department = 'Phòng KD2' THEN 'ViettelPost'
  WHEN department IN ('Phòng KD1', 'Phòng KDM') THEN 'J&T'
  ELSE ''
END
WHERE shipping_carrier = '';
