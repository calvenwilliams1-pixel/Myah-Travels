-- Risky fix #19 (2026-12-02, bug-hunt pass1-itinerary R5): duplicate
-- portal_items rows for one (portal, itinerary, view) defeated the
-- glance/today toggle-off — the toggle hid only the first row it
-- found, so a duplicate stayed visible and the wall kept rendering
-- the view. Duplicates came from a concurrent-ensure race
-- (check-then-insert with an await in between). The writers are now
-- transactional and flip every duplicate together; this index makes
-- duplicates impossible at the storage layer.
--
-- Verified 2026-12-02 before applying: zero duplicate groups in
-- prod, preview and work-clone DBs, so no rows need deduping and
-- nothing is deleted. The index is partial: library and
-- portal_specific rows carry itinerary_id NULL and are unaffected.
CREATE UNIQUE INDEX unq_portal_items_itinerary_view
  ON portal_items (portal_id, itinerary_id, source_type)
  WHERE itinerary_id IS NOT NULL;
