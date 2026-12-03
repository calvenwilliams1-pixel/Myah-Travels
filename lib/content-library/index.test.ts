// @vitest-environment node
// Desktop content-library parity tests (2026-12-01): description
// search + restore. Runs against the clone's real site.db like the
// other suites; fixtures are hard-deleted afterwards (no FK
// cascades in the real DB, and these rows have no children).

import { describe, it, expect, afterAll } from "vitest";
import { existsSync, mkdirSync, unlinkSync, writeFileSync } from "fs";
import path from "path";
import { inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { contentLibrary } from "@/drizzle/schema";
import {
  addLibraryItem,
  getLibraryItems,
  restoreLibraryItem,
  softDeleteLibraryItem,
  updateLibraryItem,
} from "./index";

const itemIds: number[] = [];
const uniq = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

const fileRels: string[] = [];
const uploadsRoot = path.join(process.cwd(), "data", "uploads");
function writeUpload(rel: string) {
  const abs = path.join(uploadsRoot, rel);
  mkdirSync(path.dirname(abs), { recursive: true });
  writeFileSync(abs, "%PDF-1.4 fix64 fixture\n");
  fileRels.push(rel);
  return abs;
}

afterAll(async () => {
  if (itemIds.length > 0) {
    await db.delete(contentLibrary).where(inArray(contentLibrary.id, itemIds));
  }
  for (const rel of fileRels) {
    try {
      unlinkSync(path.join(uploadsRoot, rel));
    } catch {
      // Already removed by the code under test.
    }
  }
});

describe("getLibraryItems search (parity pass)", () => {
  it("matches the description, not just the title", async () => {
    const marker = `zqx-${uniq()}`;
    const [row] = await addLibraryItem({
      title: `Plain title ${marker}`,
      description: `Hidden words ${marker} here`,
      type: "text",
      textContent: "x",
    });
    itemIds.push(row.id);

    const byDescription = await getLibraryItems({ search: `Hidden words ${marker}` });
    expect(byDescription.map((i) => i.id)).toContain(row.id);

    const byTitle = await getLibraryItems({ search: `Plain title ${marker}` });
    expect(byTitle.map((i) => i.id)).toContain(row.id);
  });

  it("restoreLibraryItem brings back a soft-deleted item", async () => {
    const marker = `zqx-${uniq()}`;
    const [row] = await addLibraryItem({
      title: `Restore me ${marker}`,
      type: "text",
      textContent: "x",
    });
    itemIds.push(row.id);

    await softDeleteLibraryItem(row.id);
    expect((await getLibraryItems({ search: marker })).map((i) => i.id)).not.toContain(row.id);

    await restoreLibraryItem(row.id);
    expect((await getLibraryItems({ search: marker })).map((i) => i.id)).toContain(row.id);
  });
});

describe("updateLibraryItem file replace (Risky fix #64)", () => {
  it("removes the old file when nothing references it", async () => {
    const tag = uniq();
    const oldRel = `library/fix64-${tag}-old.pdf`;
    const newRel = `library/fix64-${tag}-new.pdf`;
    const oldAbs = writeUpload(oldRel);
    writeUpload(newRel);
    const [row] = await addLibraryItem({
      title: `Fix64 replace ${tag}`,
      type: "pdf",
      filePath: oldRel,
    });
    itemIds.push(row.id);

    await updateLibraryItem(row.id, { filePath: newRel });
    expect(existsSync(oldAbs)).toBe(false);
    expect(existsSync(path.join(uploadsRoot, newRel))).toBe(true);
  });

  it("keeps the old file when another row references it", async () => {
    const tag = uniq();
    const oldRel = `library/fix64-${tag}-shared.pdf`;
    const newRel = `library/fix64-${tag}-shared-new.pdf`;
    const oldAbs = writeUpload(oldRel);
    writeUpload(newRel);
    const [row] = await addLibraryItem({
      title: `Fix64 shared ${tag}`,
      type: "pdf",
      filePath: oldRel,
    });
    itemIds.push(row.id);
    const [twin] = await addLibraryItem({
      title: `Fix64 shared twin ${tag}`,
      type: "pdf",
      filePath: oldRel,
    });
    itemIds.push(twin.id);

    await updateLibraryItem(row.id, { filePath: newRel });
    expect(existsSync(oldAbs)).toBe(true);
  });

  it("same-path update is a no-op for the file", async () => {
    const tag = uniq();
    const rel = `library/fix64-${tag}-same.pdf`;
    const abs = writeUpload(rel);
    const [row] = await addLibraryItem({
      title: `Fix64 same ${tag}`,
      type: "pdf",
      filePath: rel,
    });
    itemIds.push(row.id);

    await updateLibraryItem(row.id, { filePath: rel, title: `Fix64 same ${tag} v2` });
    expect(existsSync(abs)).toBe(true);
  });
});
