// @vitest-environment node
// Hidden-photos query (parity pass, 2026-12-01): the desktop
// Hidden view lists itinerary photos with deletedAt set — and
// nothing else. Runs against the clone's real site.db; fixture
// rows are hard-deleted after.

import { describe, it, expect, afterAll } from "vitest";
import { eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { media } from "@/drizzle/schema";
import { PHOTO_FOLDER } from "@/lib/itinerary-photos-shared";
import { getHiddenMedia } from "./index";

const uniq = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const fixtureIds: number[] = [];

afterAll(() => {
  if (fixtureIds.length > 0) {
    db.delete(media).where(inArray(media.id, fixtureIds)).run();
  }
});

async function insertFixture(folder: string, deletedAt: string | null) {
  const [row] = await db
    .insert(media)
    .values({
      filePath: `parity-test/${uniq()}.webp`,
      fileName: "parity-test.webp",
      fileType: "image/webp",
      fileSize: 1,
      folder,
      deletedAt,
    })
    .returning({ id: media.id });
  fixtureIds.push(row.id);
  return row.id;
}

describe("getHiddenMedia", () => {
  it("returns hidden itinerary photos only", async () => {
    const hiddenPhoto = await insertFixture(PHOTO_FOLDER, new Date().toISOString());
    const visiblePhoto = await insertFixture(PHOTO_FOLDER, null);
    const deletedGeneral = await insertFixture("general", new Date().toISOString());

    const hidden = await getHiddenMedia();
    const ids = hidden.map((m) => m.id);
    expect(ids).toContain(hiddenPhoto);
    expect(ids).not.toContain(visiblePhoto);
    expect(ids).not.toContain(deletedGeneral);
  });
});
