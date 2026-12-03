// CLI: report (or, with --execute, delete) upload files that no
// row references (Risky fix #64, pass4-uploads R2).
//
//   npx tsx scripts/sweep-orphan-uploads.ts            # dry run (default)
//   npx tsx scripts/sweep-orphan-uploads.ts --execute  # delete orphans
//
// Dry run prints what would be deleted and deletes nothing.
// Running with --execute against prod is Cal's call (fix log
// SKIPPED section) — this script never deletes without the flag.

import { sweepOrphanUploads } from "../lib/jobs/orphan-sweep";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

async function run() {
  const execute = process.argv.includes("--execute");
  console.log(
    execute ? "Orphan upload sweep — EXECUTE" : "Orphan upload sweep — DRY RUN"
  );
  const report = await sweepOrphanUploads({ execute });
  console.log(
    `  Files on disk: ${report.totalFiles} (${report.totalGroups} base paths, ` +
      `${report.referencedGroups} referenced)`
  );
  if (report.youngGroups.length > 0) {
    console.log(
      `  Skipped (newer than ${Math.round(report.minAgeMs / 3600000)}h guard — ` +
        `may be an upload still in flight): ${report.youngGroups.length} base path(s)`
    );
    for (const group of report.youngGroups) {
      console.log(`    - ${group.base} (${formatBytes(group.bytes)})`);
    }
  }
  if (report.orphanGroups.length === 0) {
    console.log("  No orphaned files found.");
  } else {
    console.log(
      `  Orphaned: ${report.orphanGroups.length} base path(s), ` +
        `${report.orphanFiles} file(s), ${formatBytes(report.orphanBytes)}`
    );
    for (const group of report.orphanGroups) {
      console.log(`    - ${group.base} (${formatBytes(group.bytes)})`);
      for (const file of group.files) {
        if (file !== group.base) console.log(`        ${file}`);
      }
    }
    if (execute) {
      console.log(`  Deleted ${report.deletedFiles} file(s).`);
    } else {
      console.log("  Dry run — nothing deleted. Re-run with --execute to delete.");
    }
  }
  process.exit(0);
}

run().catch((err) => {
  console.error("sweep-orphan-uploads failed:", err);
  process.exit(1);
});
