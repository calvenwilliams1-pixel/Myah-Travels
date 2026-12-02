// ============================================================
// BACKFILL — itinerary wall rows for trips created before
// auto-attach (bugfix slice D, 2026-12-02).
//
// Phone-created trips (and phone template copies) created
// itineraries with no portal_items row, so they never appeared
// on the client wall. New /m creations auto-attach; this heals
// the trips that already exist.
//
// Additive inserts only: a live itinerary on a live portal with
// no full-itinerary wall row gains one (plus At a Glance + Day
// by Day when it has no wall rows at all). Existing rows —
// hidden or visible — are never modified, so deliberate hides
// and glance/today toggles survive. Idempotent: safe to re-run.
//
// Run: npx tsx scripts/backfill-itinerary-wall-rows.ts
// ============================================================

import { backfillMissingItineraryWallRows } from "../lib/portal-items/itinerary-views";

async function run() {
  console.log("Backfilling missing itinerary wall rows...");
  const { scanned, healed } = await backfillMissingItineraryWallRows();
  console.log(
    "  Scanned " + scanned + " live itineraries on live portals"
  );
  for (const h of healed) {
    console.log(
      "  healed portal=" +
        h.portalId +
        " itinerary=" +
        h.itineraryId +
        " full=" +
        h.fullCreated +
        " glance=" +
        h.glanceCreated +
        " today=" +
        h.todayCreated
    );
  }
  console.log("Done. " + healed.length + " trip(s) healed.");
  process.exit(0);
}

run().catch((err) => {
  console.error("backfill-itinerary-wall-rows failed:", err);
  process.exit(1);
});
