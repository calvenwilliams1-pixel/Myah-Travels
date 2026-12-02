// @vitest-environment node
// Stale-prune re-check (bug-hunt pass1-booking R7, Risky #23):
// pruning by id must only remove entities that still meet the
// stale rule (used at most once, untouched 90+ days) at delete
// time. Covers the shared deleteEntityIfStale helper and the
// desktop DELETE /api/suggestions/entities/[id] handler (the /m
// prune path is covered in lib/mobile-api/settings-depth.test.ts).
// Runs against the clone's real site.db; fixtures are stamped and
// removed afterwards.

import { describe, it, expect, afterAll, vi } from "vitest";
import { eq, inArray } from "drizzle-orm";
import { NextRequest } from "next/server";

vi.mock("react", async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  return { ...actual, cache: (fn: unknown) => fn };
});

// Route tests: fake the session (requireAuth is lucia's job,
// tested elsewhere).
vi.mock("@/lib/auth", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    requireAuth: async () => ({ id: 2, username: "dev" }),
  };
});

import { db } from "@/lib/db";
import { entities } from "@/drizzle/schema";
import { deleteEntityIfStale, staleEntityCutoff } from "./entities";
import { DELETE } from "@/app/api/suggestions/entities/[id]/route";

const stamp = `r23-test-${Date.now()}`;
const createdIds: number[] = [];

afterAll(async () => {
  if (createdIds.length) {
    await db.delete(entities).where(inArray(entities.id, createdIds));
  }
});

async function insertEntity(name: string, useCount: number, lastUsedAt: string) {
  const row = await db
    .insert(entities)
    .values({ kind: "stay", canonicalName: name, identity: "{}", useCount, lastUsedAt })
    .returning({ id: entities.id });
  createdIds.push(row[0].id);
  return row[0].id;
}

async function entityExists(id: number) {
  const rows = await db.select().from(entities).where(eq(entities.id, id));
  return rows.length === 1;
}

function daysAgo(days: number) {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return d.toISOString();
}

describe("staleEntityCutoff", () => {
  it("is 90 days before now", () => {
    // Same-DST-regime span (both EDT) so local setDate arithmetic
    // lands on the same UTC time; matches the list queries, which
    // use the identical setDate approach.
    const cutoff = new Date(staleEntityCutoff(new Date("2026-08-15T12:00:00.000Z")));
    expect(cutoff.toISOString()).toBe("2026-05-17T12:00:00.000Z");
  });
});

describe("deleteEntityIfStale", () => {
  it("deletes a once-used 120-day-old entity", async () => {
    const id = await insertEntity(`${stamp}-stale`, 1, daysAgo(120));
    expect(await deleteEntityIfStale(id)).toBe(true);
    expect(await entityExists(id)).toBe(false);
    createdIds.splice(createdIds.indexOf(id), 1);
  });

  it("deletes a never-used (count 0) 120-day-old entity", async () => {
    const id = await insertEntity(`${stamp}-stale0`, 0, daysAgo(120));
    expect(await deleteEntityIfStale(id)).toBe(true);
    expect(await entityExists(id)).toBe(false);
    createdIds.splice(createdIds.indexOf(id), 1);
  });

  it("keeps a fresh entity (count 5, used today)", async () => {
    const id = await insertEntity(`${stamp}-fresh5`, 5, new Date().toISOString());
    expect(await deleteEntityIfStale(id)).toBe(false);
    expect(await entityExists(id)).toBe(true);
  });

  it("keeps a once-used but recently touched entity", async () => {
    const id = await insertEntity(`${stamp}-recent1`, 1, new Date().toISOString());
    expect(await deleteEntityIfStale(id)).toBe(false);
    expect(await entityExists(id)).toBe(true);
  });

  it("keeps a twice-used old entity", async () => {
    const id = await insertEntity(`${stamp}-old2`, 2, daysAgo(120));
    expect(await deleteEntityIfStale(id)).toBe(false);
    expect(await entityExists(id)).toBe(true);
  });

  it("keeps an entity used 89 days ago (inside the window)", async () => {
    const id = await insertEntity(`${stamp}-edge89`, 1, daysAgo(89));
    expect(await deleteEntityIfStale(id)).toBe(false);
    expect(await entityExists(id)).toBe(true);
  });

  it("returns false for a missing id", async () => {
    expect(await deleteEntityIfStale(999999999)).toBe(false);
  });
});

describe("desktop DELETE /api/suggestions/entities/[id]", () => {
  function callDelete(id: string) {
    return DELETE(
      new NextRequest(`http://localhost/api/suggestions/entities/${id}`, {
        method: "DELETE",
      }),
      { params: { id } }
    );
  }

  it("deletes a stale entity (200 success)", async () => {
    const id = await insertEntity(`${stamp}-desk-stale`, 1, daysAgo(120));
    const res = await callDelete(String(id));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
    expect(await entityExists(id)).toBe(false);
    createdIds.splice(createdIds.indexOf(id), 1);
  });

  it("refuses a fresh entity (409, row kept)", async () => {
    const id = await insertEntity(`${stamp}-desk-fresh`, 5, new Date().toISOString());
    const res = await callDelete(String(id));
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error).toContain("no longer stale");
    expect(await entityExists(id)).toBe(true);
  });

  it("refuses an entity that became fresh after listing (409, row kept)", async () => {
    const id = await insertEntity(`${stamp}-desk-raced`, 1, daysAgo(120));
    await db
      .update(entities)
      .set({ useCount: 2, lastUsedAt: new Date().toISOString() })
      .where(eq(entities.id, id));
    const res = await callDelete(String(id));
    expect(res.status).toBe(409);
    expect(await entityExists(id)).toBe(true);
  });

  it("rejects a non-numeric id (400)", async () => {
    const res = await callDelete("abc");
    expect(res.status).toBe(400);
  });
});
