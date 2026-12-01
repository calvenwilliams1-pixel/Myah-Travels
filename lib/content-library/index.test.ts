// @vitest-environment node
// Desktop content-library parity tests (2026-12-01): description
// search + restore. Runs against the clone's real site.db like the
// other suites; fixtures are hard-deleted afterwards (no FK
// cascades in the real DB, and these rows have no children).

import { describe, it, expect, afterAll } from "vitest";
import { inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { contentLibrary } from "@/drizzle/schema";
import {
  addLibraryItem,
  getLibraryItems,
  restoreLibraryItem,
  softDeleteLibraryItem,
} from "./index";

const itemIds: number[] = [];
const uniq = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

afterAll(async () => {
  if (itemIds.length > 0) {
    await db.delete(contentLibrary).where(inArray(contentLibrary.id, itemIds));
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
