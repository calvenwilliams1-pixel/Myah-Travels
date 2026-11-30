-- 0040: optional photos on itinerary segments and stays.
-- Nullable TEXT columns; NULL = no photo (card renders as before).
-- Applied manually via sqlite3 (drizzle migrator has no journal).
ALTER TABLE itinerary_segments ADD COLUMN image_path TEXT;
ALTER TABLE itinerary_segments ADD COLUMN image_alt TEXT;
ALTER TABLE itinerary_stays ADD COLUMN image_path TEXT;
ALTER TABLE itinerary_stays ADD COLUMN image_alt TEXT;
