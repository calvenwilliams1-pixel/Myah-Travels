// @vitest-environment node
// getCertifications visibility filter (settings surface P1,
// 2026-11-30): hidden certifications must not reach the footer.
// Runs against the clone's real site.db; test rows are deleted
// after.

import { describe, it, expect, afterAll, vi } from "vitest";

// lib/settings wraps getAllSettings in React cache(), which only
// exists in the RSC runtime — identity-mock it for tests.
vi.mock("react", async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  return { ...actual, cache: (fn: unknown) => fn };
});

import { eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { certifications } from "@/drizzle/schema";
import { getCertifications } from "./index";

const createdIds: number[] = [];

afterAll(async () => {
  if (createdIds.length > 0) {
    await db.delete(certifications).where(inArray(certifications.id, createdIds));
  }
});

describe("getCertifications", () => {
  it("returns visible rows only", async () => {
    const stamp = `p1-test-${Date.now()}`;
    const visible = await db
      .insert(certifications)
      .values({ title: `${stamp}-visible`, isVisible: true })
      .returning();
    const hidden = await db
      .insert(certifications)
      .values({ title: `${stamp}-hidden`, isVisible: false })
      .returning();
    const deleted = await db
      .insert(certifications)
      .values({
        title: `${stamp}-deleted`,
        isVisible: true,
        deletedAt: new Date().toISOString(),
      })
      .returning();
    createdIds.push(visible[0].id, hidden[0].id, deleted[0].id);

    const titles = (await getCertifications()).map((c) => c.title);
    expect(titles).toContain(`${stamp}-visible`);
    expect(titles).not.toContain(`${stamp}-hidden`);
    expect(titles).not.toContain(`${stamp}-deleted`);
  });
});
