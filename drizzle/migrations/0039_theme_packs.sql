-- Theme packs (2026-11-29): per-trip "look" — palette + font + art
-- bundle resolved at render time, never copied into other columns.
-- theme_pack: stable slug ('japan' | 'beach' | 'city' | 'alpine');
-- NULL = Classic (today's look). theme_art: JSON overrides
-- {v:1, cover:<asset-id>|'off', divider:<asset-id>|'off'};
-- absent key = pack default. Additive only; applied manually with
-- sqlite3 (db:migrate has no journal) after a DB snapshot.
ALTER TABLE itineraries ADD COLUMN theme_pack TEXT;
ALTER TABLE itineraries ADD COLUMN theme_art TEXT;
