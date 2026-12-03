import fs from "fs/promises";
import path from "path";
import { isPathReferenced, normalizeRel } from "./portal-purge";

/**
 * Orphan upload sweep (Risky fix #64, pass4-uploads R2).
 *
 * Walks the uploads tree, groups files by their normalized base
 * path (a photo's -2400/-1100/-320 variants group under the
 * 1600 base), and asks the portal purge's exhaustive reference
 * check (fix #63: every path column + text/JSON store, media
 * rows included) whether anything still references each group.
 * Groups with no reference are orphans: replaced library files
 * from before fix #64, partial writes, legacy leftovers.
 *
 * DRY-RUN BY DEFAULT: without `execute: true` this only reports
 * — it deletes nothing. Running with execute against prod is
 * Cal's call (fix log SKIPPED section: "Orphan-file sweep:
 * code + dry-run counts only; running it against prod deletes
 * files = Cal's call").
 *
 * MINIMUM-AGE GUARD (consensus C2, 2026-12-03): a group is only
 * orphan-eligible when its NEWEST file is older than `minAgeMs`
 * (default 24h). An upload writes the file before its DB row
 * commits, so a just-written file can look unreferenced for a
 * few seconds — the guard makes that race unreachable. Younger
 * unreferenced groups are reported as `youngGroups` (skipped),
 * never deleted, in both dry-run and execute modes.
 *
 * A file with a media row is a library asset (Media page /
 * Photos library), never an orphan — replaced segment/stay
 * photos therefore never appear here. That is DECIDED, not
 * pending (consensus E2-a, 2026-12-03: keep the library model,
 * no auto-unlink; revisit trigger in lib/media/invariant.test.ts).
 *
 * Hidden (soft-deleted) media rows still count as references:
 * isPathReferenced checks for ANY media row with the path,
 * regardless of deletedAt. A hidden photo's file is therefore
 * never swept — hiding is a library-visibility state, and the
 * photo may be un-hidden or still served to live portals.
 * Pinned by orphan-sweep.test.ts ("a hidden media row still
 * counts as a reference").
 *
 * tsx constraint: loaded by scripts/sweep-orphan-uploads.ts via
 * tsx, whose CJS loader cannot resolve ESM-only deps
 * (file-type). This module imports only node builtins and
 * ./portal-purge (which keeps its own LIKE-helper copies for
 * the same reason) — never lib/media.
 */

const UPLOADS_DIR =
  process.env.UPLOADS_DIR || path.join(process.cwd(), "data", "uploads");

/** Default minimum age before an unreferenced group may be swept. */
export const DEFAULT_MIN_AGE_MS = 24 * 60 * 60 * 1000;

export interface OrphanGroup {
  /** Normalized base path (variants grouped under it). */
  base: string;
  /** Relative paths of the group's files actually on disk. */
  files: string[];
  bytes: number;
}

export interface SweepReport {
  execute: boolean;
  /** Minimum-age guard applied (ms). Groups younger than this are
   * reported in youngGroups and never deleted. */
  minAgeMs: number;
  totalFiles: number;
  totalGroups: number;
  referencedGroups: number;
  orphanGroups: OrphanGroup[];
  orphanFiles: number;
  orphanBytes: number;
  /** Unreferenced groups skipped by the minimum-age guard. */
  youngGroups: OrphanGroup[];
  /** Files actually removed; always 0 in a dry run. */
  deletedFiles: number;
}

/** Collect every file under root as a root-relative path. Real
 * directories only — symlinked dirs are not descended into, so
 * the walk can never escape the uploads root. */
async function walkUploads(root: string): Promise<string[]> {
  const out: string[] = [];
  async function walk(dir: string): Promise<void> {
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return; // missing/unreadable dir -> nothing to report
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(full);
      } else if (entry.isFile()) {
        out.push(path.relative(root, full).replace(/\\/g, "/"));
      }
    }
  }
  await walk(root);
  return out;
}

export async function sweepOrphanUploads(opts?: {
  execute?: boolean;
  /** Minimum age (ms) of a group's newest file before the group
   * counts as an orphan. Defaults to DEFAULT_MIN_AGE_MS (24h);
   * pass 0 to disable the guard (tests). */
  minAgeMs?: number;
}): Promise<SweepReport> {
  const execute = opts?.execute === true;
  const minAgeMs = opts?.minAgeMs ?? DEFAULT_MIN_AGE_MS;
  const root = path.resolve(UPLOADS_DIR);
  const rels = await walkUploads(root);

  const groups = new Map<
    string,
    { files: string[]; bytes: number; newestMtimeMs: number }
  >();
  for (const rel of rels) {
    const base = normalizeRel(rel);
    const group = groups.get(base) ?? { files: [], bytes: 0, newestMtimeMs: 0 };
    group.files.push(rel);
    try {
      const stat = await fs.stat(path.join(root, rel));
      group.bytes += stat.size;
      group.newestMtimeMs = Math.max(group.newestMtimeMs, stat.mtimeMs);
    } catch {
      // Vanished mid-walk; still reported by name. Treat as young
      // so the guard keeps it out of the delete set.
      group.newestMtimeMs = Math.max(group.newestMtimeMs, Date.now());
    }
    groups.set(base, group);
  }

  const orphanGroups: OrphanGroup[] = [];
  const youngGroups: OrphanGroup[] = [];
  let referencedGroups = 0;
  const now = Date.now();
  for (const [base, group] of groups) {
    if (await isPathReferenced(base)) {
      referencedGroups++;
      continue;
    }
    const entry: OrphanGroup = {
      base,
      files: [...group.files].sort(),
      bytes: group.bytes,
    };
    // Clamp at 0: stat mtimeMs carries sub-ms precision Date.now()
    // truncates, so a file written microseconds before the sweep
    // can read as "from the future" — that must not count as
    // negative age (with minAgeMs=0 it would wrongly land young).
    const ageMs = Math.max(0, now - group.newestMtimeMs);
    if (ageMs < minAgeMs) {
      youngGroups.push(entry);
    } else {
      orphanGroups.push(entry);
    }
  }
  orphanGroups.sort((a, b) => a.base.localeCompare(b.base));
  youngGroups.sort((a, b) => a.base.localeCompare(b.base));

  let deletedFiles = 0;
  if (execute) {
    for (const group of orphanGroups) {
      for (const rel of group.files) {
        const abs = path.resolve(path.join(root, rel));
        if (!abs.startsWith(root + path.sep)) continue;
        try {
          await fs.unlink(abs);
          deletedFiles++;
        } catch {
          // Already gone or locked — a re-run reports the rest.
        }
      }
    }
  }

  return {
    execute,
    minAgeMs,
    totalFiles: rels.length,
    totalGroups: groups.size,
    referencedGroups,
    orphanGroups,
    orphanFiles: orphanGroups.reduce((n, g) => n + g.files.length, 0),
    orphanBytes: orphanGroups.reduce((n, g) => n + g.bytes, 0),
    youngGroups,
    deletedFiles,
  };
}
