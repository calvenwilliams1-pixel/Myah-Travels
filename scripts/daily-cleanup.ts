// CLI: run the scheduled daily cleanup (consensus C1, 2026-12-03).
// In production this runs daily via cron at 04:00 (staggered from
// the 02:00 backup and the 03:00 portal purge). In dev, run
// manually:
//
//   npx tsx scripts/daily-cleanup.ts          # trim + purge
//   npx tsx scripts/daily-cleanup.ts --dry    # counts only
//
// Trims activity_log rows older than 365 days and hard-deletes
// rows soft-deleted more than 365 days ago (DB rows only — files
// are never unlinked here; the orphan sweep owns files). Never
// anonymizes clients: that stays unwired by design.

import { runScheduledDailyCleanup } from "../lib/jobs/daily-cleanup";

async function run() {
  const isDry = process.argv.includes("--dry");
  console.log(isDry ? "Daily cleanup — DRY RUN" : "Daily cleanup — LIVE");

  const result = await runScheduledDailyCleanup({ dryRun: isDry });

  const activityCount =
    "count" in result.activity ? result.activity.count : "unknown";
  console.log(
    `  Activity rows ${isDry ? "eligible" : "trimmed"} (>365d): ${activityCount}`
  );
  console.log(
    `  Soft-deleted rows ${isDry ? "eligible" : "purged"} (>365d): ${result.purged.total}`
  );
  for (const [table, count] of Object.entries(result.purged.perTable)) {
    if (count > 0) console.log(`    - ${table}: ${count}`);
  }
  process.exit(0);
}

run().catch((err) => {
  console.error("daily-cleanup failed:", err);
  process.exit(1);
});
