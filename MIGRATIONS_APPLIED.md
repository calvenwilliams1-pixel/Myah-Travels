# Migrations applied

`db:migrate` is broken (no drizzle journal) — migrations are applied
manually with sqlite3. This ledger records what has been applied
where, so nobody re-runs one. Add a row whenever you apply one.

| Migration | Work clone (~/mct-work) | Preview (~/mycaltravels-preview) | Prod (~/mycaltravels) |
|---|---|---|---|
| 0001–0037 | applied historically | applied historically | applied historically |
| 0038_mobile_tombstones | 2026-11-29 | 2026-11-29 | 2026-11-29 |
| 0039_theme_packs | 2026-11-29 | 2026-11-29 | 2026-11-29 |
| 0040_itinerary_photos | 2026-11-30 | 2026-11-30 | 2026-11-30 |
| 0041_media_category | 2026-11-30 | 2026-11-30 | 2026-11-30 |
| 0042_mobile_posts | 2026-11-30 | 2026-11-30 | 2026-11-30 |
| 0043_wall_notices_display_mode | 2026-11-30 | 2026-11-30 | 2026-11-30 |
| 0044_notice_expiry_urgent | 2026-11-30 | 2026-11-30 | 2026-11-30 |
| 0045_media_tags | 2026-12-01 | 2026-12-01 | 2026-12-01 |
| 0046_bookings | 2026-12-01 | 2026-12-01 | 2026-12-01 |
| 0047_portal_offline_ready | 2026-12-01 | 2026-12-01 | 2026-12-01 |
| 0048_idempotency_user_scope | 2026-12-02 | 2026-12-02 | 2026-12-02 |
| 0049_portal_items_itinerary_view_unique | 2026-12-02 | 2026-12-02 | 2026-12-02 |
| 0050_email_type | 2026-12-03 | 2026-12-03 | 2026-12-03 |
