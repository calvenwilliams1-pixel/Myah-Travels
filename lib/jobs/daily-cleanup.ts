import { cleanupOldActivity } from "@/lib/logging";
import { purgeSoftDeletedRecords } from "./index";

/**
 * The scheduled daily housekeeping (consensus C1, 2026-12-03),
 * run by scripts/daily-cleanup.ts from cron at 04:00 — staggered
 * from the 02:00 backup and the 03:00 portal purge.
 *
 * Deliberately calls the two safe jobs INDIVIDUALLY rather than
 * the runDailyCleanup/runWeeklyCleanup bundles: the bundles were
 * the trap (runWeeklyCleanup anonymized inactive clients).
 * anonymizeInactiveClients must NEVER be added here — it is
 * irreversible PII destruction and stays unwired by design (see
 * the note on that function in lib/jobs/index.ts). The guard test
 * in lib/jobs/index.test.ts pins this.
 */
export async function runScheduledDailyCleanup(options?: { dryRun?: boolean }) {
  const dryRun = options?.dryRun ?? false;

  const activity = await cleanupOldActivity(365, { dryRun });
  const purged = await purgeSoftDeletedRecords(365, { dryRun });

  return { dryRun, activity, purged };
}
