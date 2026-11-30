-- 0041: photo library categories on media rows.
-- Flat, fixed, app-validated category set (see
-- lib/itinerary-photos-shared.ts PHOTO_CATEGORIES). NULL reads as
-- "other" in picker queries. Applied manually via sqlite3 (drizzle
-- migrator has no journal).
ALTER TABLE media ADD COLUMN category TEXT;
CREATE INDEX media_picker_idx ON media(folder, deleted_at, category, id DESC);
CREATE INDEX idx_segments_image_path ON itinerary_segments(image_path);
CREATE INDEX idx_stays_image_path ON itinerary_stays(image_path);
