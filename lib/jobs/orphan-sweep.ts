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
 * A file with a media row is a library asset (Media page /
 * Photos library), never an orphan — replaced segment/stay
 * photos therefore never appear here; whether they should ever
 * leave the library is HELD-FOR-CONSENSUS (fix log #64).
 *
 * tsx constraint: loaded by scripts/sweep-orphan-uploads.ts via
 * tsx, whose CJS loader cannot resolve ESM-only deps
 * (file-type). This module imports only node builtins and
 * ./portal-purge (which keeps its own LIKE-helper copies for
 * the same reason) — never lib/media.
 */

const UPLOADS_DIR =
  process.env.UPLOADS_DIR || path.join(process.cwd(), "data", "uploads");

export interface OrphanGroup {
  /** Normalized base path (variants grouped under it). */
  base: string;
  /** Relative paths of the group's files actually on disk. */
  files: string[];
  bytes: number;
}

export interface SweepReport {
  execute: boolean;
  totalFiles: number;
  totalGroups: number;
  referencedGroups: number;
  orphanGroups: OrphanGroup[];
  orphanFiles: number;
  orphanBytes: number;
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
}): Promise<SweepReport> {
  const execute = opts?.execute === true;
  const root = path.resolve(UPLOADS_DIR);
  const rels = await walkUploads(root);

  const groups = new Map<string, { files: string[]; bytes: number }>();
  for (const rel of rels) {
    const base = normalizeRel(rel);
    const group = groups.get(base) ?? { files: [], bytes: 0 };
    group.files.push(rel);
    try {
      group.bytes += (await fs.stat(path.join(root, rel))).size;
    } catch {
      // Vanished mid-walk; still reported by name.
    }
    groups.set(base, group);
  }

  const orphanGroups: OrphanGroup[] = [];
  let referencedGroups = 0;
  for (const [base, group] of groups) {
    if (await isPathReferenced(base)) {
      referencedGroups++;
      continue;
    }
    orphanGroups.push({
      base,
      files: [...group.files].sort(),
      bytes: group.bytes,
    });
  }
  orphanGroups.sort((a, b) => a.base.localeCompare(b.base));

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
    totalFiles: rels.length,
    totalGroups: groups.size,
    referencedGroups,
    orphanGroups,
    orphanFiles: orphanGroups.reduce((n, g) => n + g.files.length, 0),
    orphanBytes: orphanGroups.reduce((n, g) => n + g.bytes, 0),
    deletedFiles,
  };
}
