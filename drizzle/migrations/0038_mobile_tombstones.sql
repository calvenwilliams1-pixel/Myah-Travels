CREATE TABLE IF NOT EXISTS mobile_undo_tombstones (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  itinerary_id INTEGER,
  portal_id INTEGER,
  label TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tombstones_itinerary ON mobile_undo_tombstones(itinerary_id);
CREATE INDEX IF NOT EXISTS idx_tombstones_portal ON mobile_undo_tombstones(portal_id);
CREATE INDEX IF NOT EXISTS idx_tombstones_expires ON mobile_undo_tombstones(expires_at);
CREATE UNIQUE INDEX IF NOT EXISTS unq_days_section_date ON itinerary_days(section_id, date);
