-- Read-tracking for the companion plan (2026-11-29).
-- portal_item_views: one row per member per tracked item
-- (document = portal_items id, itinerary = itineraries id,
-- wall = the portal id itself).
-- idempotency_keys: for the phone builder's composite endpoints.
-- itineraries.revision: monotonic content version, bumped by the
-- triggers below on every child-table write, so "updated since
-- they last looked" never depends on timestamps. The triggers are
-- invisible to Drizzle; this file is their documentation.
-- Additive only; existing rows unaffected.

CREATE TABLE portal_item_views (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  portal_id INTEGER NOT NULL REFERENCES portals(id) ON DELETE CASCADE,
  member_id INTEGER NOT NULL REFERENCES portal_members(id) ON DELETE CASCADE,
  item_kind TEXT NOT NULL,
  item_id INTEGER NOT NULL,
  first_viewed_at TEXT DEFAULT CURRENT_TIMESTAMP,
  last_viewed_at TEXT DEFAULT CURRENT_TIMESTAMP,
  view_count INTEGER NOT NULL DEFAULT 1,
  last_seen_version INTEGER
);
CREATE UNIQUE INDEX unq_portal_item_views_member_item
  ON portal_item_views(member_id, item_kind, item_id);
CREATE INDEX idx_portal_item_views_portal_id ON portal_item_views(portal_id);
CREATE INDEX idx_portal_item_views_member_id ON portal_item_views(member_id);

CREATE TABLE idempotency_keys (
  key TEXT NOT NULL,
  endpoint TEXT NOT NULL,
  response_json TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (key, endpoint)
);

ALTER TABLE itineraries ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;

CREATE TRIGGER trg_itin_rev_sections_ins AFTER INSERT ON itinerary_sections BEGIN
  UPDATE itineraries SET revision = revision + 1 WHERE id = NEW.itinerary_id;
END;
CREATE TRIGGER trg_itin_rev_sections_upd AFTER UPDATE ON itinerary_sections BEGIN
  UPDATE itineraries SET revision = revision + 1 WHERE id = NEW.itinerary_id;
END;
CREATE TRIGGER trg_itin_rev_sections_del AFTER DELETE ON itinerary_sections BEGIN
  UPDATE itineraries SET revision = revision + 1 WHERE id = OLD.itinerary_id;
END;

CREATE TRIGGER trg_itin_rev_days_ins AFTER INSERT ON itinerary_days BEGIN
  UPDATE itineraries SET revision = revision + 1
  WHERE id = (SELECT itinerary_id FROM itinerary_sections WHERE id = NEW.section_id);
END;
CREATE TRIGGER trg_itin_rev_days_upd AFTER UPDATE ON itinerary_days BEGIN
  UPDATE itineraries SET revision = revision + 1
  WHERE id = (SELECT itinerary_id FROM itinerary_sections WHERE id = NEW.section_id);
END;
CREATE TRIGGER trg_itin_rev_days_del AFTER DELETE ON itinerary_days BEGIN
  UPDATE itineraries SET revision = revision + 1
  WHERE id = (SELECT itinerary_id FROM itinerary_sections WHERE id = OLD.section_id);
END;

CREATE TRIGGER trg_itin_rev_segments_ins AFTER INSERT ON itinerary_segments BEGIN
  UPDATE itineraries SET revision = revision + 1
  WHERE id = (SELECT s.itinerary_id FROM itinerary_sections s
              JOIN itinerary_days d ON d.section_id = s.id WHERE d.id = NEW.day_id);
END;
CREATE TRIGGER trg_itin_rev_segments_upd AFTER UPDATE ON itinerary_segments BEGIN
  UPDATE itineraries SET revision = revision + 1
  WHERE id = (SELECT s.itinerary_id FROM itinerary_sections s
              JOIN itinerary_days d ON d.section_id = s.id WHERE d.id = NEW.day_id);
END;
CREATE TRIGGER trg_itin_rev_segments_del AFTER DELETE ON itinerary_segments BEGIN
  UPDATE itineraries SET revision = revision + 1
  WHERE id = (SELECT s.itinerary_id FROM itinerary_sections s
              JOIN itinerary_days d ON d.section_id = s.id WHERE d.id = OLD.day_id);
END;

CREATE TRIGGER trg_itin_rev_stays_ins AFTER INSERT ON itinerary_stays BEGIN
  UPDATE itineraries SET revision = revision + 1
  WHERE id = (SELECT itinerary_id FROM itinerary_sections WHERE id = NEW.section_id);
END;
CREATE TRIGGER trg_itin_rev_stays_upd AFTER UPDATE ON itinerary_stays BEGIN
  UPDATE itineraries SET revision = revision + 1
  WHERE id = (SELECT itinerary_id FROM itinerary_sections WHERE id = NEW.section_id);
END;
CREATE TRIGGER trg_itin_rev_stays_del AFTER DELETE ON itinerary_stays BEGIN
  UPDATE itineraries SET revision = revision + 1
  WHERE id = (SELECT itinerary_id FROM itinerary_sections WHERE id = OLD.section_id);
END;

CREATE TRIGGER trg_itin_rev_legs_ins AFTER INSERT ON itinerary_travel_legs BEGIN
  UPDATE itineraries SET revision = revision + 1
  WHERE id = (SELECT s.itinerary_id FROM itinerary_sections s
              JOIN itinerary_days d ON d.section_id = s.id
              JOIN itinerary_segments g ON g.day_id = d.id WHERE g.id = NEW.segment_id);
END;
CREATE TRIGGER trg_itin_rev_legs_upd AFTER UPDATE ON itinerary_travel_legs BEGIN
  UPDATE itineraries SET revision = revision + 1
  WHERE id = (SELECT s.itinerary_id FROM itinerary_sections s
              JOIN itinerary_days d ON d.section_id = s.id
              JOIN itinerary_segments g ON g.day_id = d.id WHERE g.id = NEW.segment_id);
END;
CREATE TRIGGER trg_itin_rev_legs_del AFTER DELETE ON itinerary_travel_legs BEGIN
  UPDATE itineraries SET revision = revision + 1
  WHERE id = (SELECT s.itinerary_id FROM itinerary_sections s
              JOIN itinerary_days d ON d.section_id = s.id
              JOIN itinerary_segments g ON g.day_id = d.id WHERE g.id = OLD.segment_id);
END;

CREATE TRIGGER trg_itin_rev_blocks_ins AFTER INSERT ON itinerary_blocks BEGIN
  UPDATE itineraries SET revision = revision + 1 WHERE id = NEW.itinerary_id;
END;
CREATE TRIGGER trg_itin_rev_blocks_upd AFTER UPDATE ON itinerary_blocks BEGIN
  UPDATE itineraries SET revision = revision + 1 WHERE id = NEW.itinerary_id;
END;
CREATE TRIGGER trg_itin_rev_blocks_del AFTER DELETE ON itinerary_blocks BEGIN
  UPDATE itineraries SET revision = revision + 1 WHERE id = OLD.itinerary_id;
END;
