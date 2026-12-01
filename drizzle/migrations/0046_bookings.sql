-- 0046: ClientLinq booking sheets (Booking Sheet Step A, 2026-12-01).
-- Agent-only booking records that feed the click-to-copy reference
-- sheet Myah uses while keying bookings into TTAND's ClientLinq.
-- Separate from itineraries; a booking may link to one itinerary
-- (prefill source) but never requires one.
-- copied_fields is a JSON array of sheet field keys already pasted
-- into ClientLinq, so an interrupted invoice can be resumed.
-- Pricing columns are agent-only working numbers (never rendered
-- client-side). NO passport/DOB/citizenship/card data is stored —
-- by design (PIPEDA); the sheet shows a "look this up" marker.
-- source_blob is reserved for the Step B confirmation parser.
-- Additive only: no existing table or row is touched.
-- Applied manually via sqlite3 (drizzle migrator has no journal).

CREATE TABLE bookings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  booked_by TEXT NOT NULL DEFAULT 'Myah',
  client_name TEXT,
  pax_names TEXT,
  trip_start TEXT,
  trip_end TEXT,
  itinerary_id INTEGER REFERENCES itineraries(id) ON DELETE SET NULL,
  source_blob TEXT,
  copied_fields TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT
);

CREATE TABLE booking_reservations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  booking_id INTEGER NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  supplier_name TEXT,
  confirmation_number TEXT,
  product_type TEXT,
  depart_date TEXT,
  depart_time TEXT,
  depart_city TEXT,
  return_date TEXT,
  return_time TEXT,
  return_city TEXT,
  property_name TEXT,
  room_service_text TEXT,
  flight_details TEXT,
  remarks TEXT,
  published_fare REAL,
  selling_fare REAL,
  tax_amount REAL,
  commission REAL,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT
);

CREATE INDEX idx_bookings_itinerary_id ON bookings(itinerary_id);
CREATE INDEX idx_booking_reservations_booking_id ON booking_reservations(booking_id);
