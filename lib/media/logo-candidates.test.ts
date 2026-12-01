// @vitest-environment node
// Logo picker candidates (settings surface v1.2, 2026-11-30):
// brand/ first, client-referenced images excluded. Runs
// against the clone's real site.db; fixture rows are removed
// afterwards.

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { media, portalItems } from "@/drizzle/schema";
import { listLogoCandidates } from "./index";

const PATHS = {
  brand: "brand/logo-candidates-test.webp",
  general: "general/logo-candidates-test.webp",
  referenced: "general/logo-candidates-referenced.webp",
  doc: "general/logo-candidates-doc.pdf",
};

let portalItemId: number | null = null;

beforeAll(async () => {
  await db.insert(media).values([
    { filePath: PATHS.brand, fileName: "b.webp", fileType: "image/webp", folder: "brand" },
    { filePath: PATHS.general, fileName: "g.webp", fileType: "image/webp", folder: "general" },
    { filePath: PATHS.referenced, fileName: "r.webp", fileType: "image/webp", folder: "general" },
    { filePath: PATHS.doc, fileName: "d.pdf", fileType: "application/pdf", folder: "general" },
  ]);
  const portals = await db.query.portals.findMany({ limit: 1 });
  const portalId = portals[0]?.id;
  if (portalId) {
    const rows = await db
      .insert(portalItems)
      .values({
        portalId,
        sourceType: "library",
        title: "logo-candidates-test",
        type: "image",
        filePath: PATHS.referenced,
      })
      .returning();
    portalItemId = rows[0]?.id ?? null;
  }
});

afterAll(async () => {
  if (portalItemId) {
    await db.delete(portalItems).where(eq(portalItems.id, portalItemId));
  }
  await db.delete(media).where(inArray(media.filePath, Object.values(PATHS)));
});

describe("listLogoCandidates", () => {
  it("puts brand/ first and excludes referenced + non-image rows", async () => {
    const items = await listLogoCandidates();
    const paths = items.map((i) => i.path);
    expect(paths).toContain(PATHS.brand);
    expect(paths).toContain(PATHS.general);
    expect(paths).not.toContain(PATHS.doc);
    if (portalItemId) {
      expect(paths).not.toContain(PATHS.referenced);
    }
    expect(paths.indexOf(PATHS.brand)).toBeLessThan(paths.indexOf(PATHS.general));
  });
});
