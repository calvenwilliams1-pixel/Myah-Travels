// @vitest-environment node
// Risky fix #10 (2026-12-02, bug-hunt pass1-r1 R15): idempotency
// lookups matched (key, endpoint) only, so a second admin reusing
// the same Idempotency-Key got the first admin's stored response as
// a replay — or a 409 when the body differed. Keys are now scoped
// per user: (key, endpoint, user_id), in both wrappers and every
// upload route that does its own lookup.
//
// Same-user semantics are unchanged (identical body replays,
// different body 409s). Cross-user, the same key is an independent
// execution. Real DB, tagged fixtures, cleaned up after.

import { describe, it, expect, afterAll, vi } from "vitest";
import { NextRequest } from "next/server";
import { randomUUID } from "crypto";
import fs from "fs";
import os from "os";
import path from "path";
import { File as NodeFile } from "node:buffer";
import { eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  idempotencyKeys,
  portalDocuments,
  portalItems,
  portals,
} from "@/drizzle/schema";
import { createPortal } from "@/lib/portal";
import { MobileApiError, withIdempotency } from "@/lib/mobile-api";
import { withIdempotencyAsync } from "@/lib/mobile-api/people";
import { POST as documentsPOST } from "@/app/api/m/portals/[id]/documents/route";
import { POST as wallUploadPOST } from "@/app/api/m/portals/[id]/items/upload/route";
import { POST as desktopDocumentsPOST } from "@/app/api/portal/[id]/documents/route";

// Route tests: fake the session (requireAuth is lucia's job, tested
// elsewhere); Origin checks read SITE_URL at call time.
const authState = vi.hoisted(() => ({ userId: 2 }));
vi.mock("@/lib/auth", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    requireAuth: async () => ({
      id: authState.userId,
      username: authState.userId === 1 ? "myah" : "dev",
    }),
  };
});
process.env.SITE_URL = "https://mycaltravels.example.test";
const ORIGIN = "https://mycaltravels.example.test";

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "r15-uploads-"));
process.env.UPLOADS_DIR = tmpRoot;

const TAG = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const portalIds: number[] = [];
const idemKeys: string[] = [];

function newKey(): string {
  const k = randomUUID();
  idemKeys.push(k);
  return k;
}

async function makePortal(): Promise<number> {
  const [portal] = await createPortal({ name: `R15 scope ${TAG}` });
  portalIds.push(portal.id);
  return portal.id;
}

afterAll(async () => {
  for (const id of portalIds) {
    await db.delete(portalDocuments).where(eq(portalDocuments.portalId, id));
    await db.delete(portalItems).where(eq(portalItems.portalId, id));
    await db.delete(portals).where(eq(portals.id, id));
  }
  if (idemKeys.length) {
    await db.delete(idempotencyKeys).where(inArray(idempotencyKeys.key, idemKeys));
  }
  await db
    .delete(idempotencyKeys)
    .where(eq(idempotencyKeys.endpoint, `POST /test/r15-sync-${TAG}`));
  await db
    .delete(idempotencyKeys)
    .where(eq(idempotencyKeys.endpoint, `POST /test/r15-async-${TAG}`));
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

// ------------------------------------------------------------------
// Sync wrapper (lib/mobile-api/index.ts)
// ------------------------------------------------------------------

describe("withIdempotency is scoped per user (R15)", () => {
  const endpoint = `POST /test/r15-sync-${TAG}`;
  let runs = 0;
  const execute = () => ({ status: 201, payload: { run: ++runs } });

  it("same user + same key + same body replays; different body 409s", () => {
    const key = newKey();
    const first = withIdempotency({ key, endpoint, userId: 2, body: { a: 1 }, execute });
    expect(first.replayed).toBe(false);
    expect((first.payload as { run: number }).run).toBe(1);

    const retry = withIdempotency({ key, endpoint, userId: 2, body: { a: 1 }, execute });
    expect(retry.replayed).toBe(true);
    expect((retry.payload as { run: number }).run).toBe(1);
    expect(runs).toBe(1);

    expect(() =>
      withIdempotency({ key, endpoint, userId: 2, body: { a: 2 }, execute })
    ).toThrowError(expect.objectContaining({ status: 409, code: "idempotency_conflict" }));
    expect(runs).toBe(1);
  });

  it("a different user with the same key executes independently — no replay, no cross-user 409", () => {
    const key = newKey();
    const mine = withIdempotency({ key, endpoint, userId: 2, body: { a: 1 }, execute });
    expect(mine.replayed).toBe(false);
    const myRun = (mine.payload as { run: number }).run;

    // Same key, same body, other user: must NOT replay my result.
    const theirs = withIdempotency({ key, endpoint, userId: 1, body: { a: 1 }, execute });
    expect(theirs.replayed).toBe(false);
    expect((theirs.payload as { run: number }).run).toBeGreaterThan(myRun);

    // Each user now replays only their own stored result.
    const myRetry = withIdempotency({ key, endpoint, userId: 2, body: { a: 1 }, execute });
    expect(myRetry.replayed).toBe(true);
    expect((myRetry.payload as { run: number }).run).toBe(myRun);
    const theirRetry = withIdempotency({ key, endpoint, userId: 1, body: { a: 1 }, execute });
    expect(theirRetry.replayed).toBe(true);
    expect((theirRetry.payload as { run: number }).run).toBe(
      (theirs.payload as { run: number }).run
    );
  });

  it("a different user with the same key and a different body does not 409", () => {
    const key = newKey();
    withIdempotency({ key, endpoint, userId: 2, body: { a: 1 }, execute });
    // Body differs from user 2's stored body, but user 1 has no row
    // for this key yet — independent execution, not a conflict.
    const theirs = withIdempotency({ key, endpoint, userId: 1, body: { a: 99 }, execute });
    expect(theirs.replayed).toBe(false);
    // User 1's own conflict still fires against their own row.
    expect(() =>
      withIdempotency({ key, endpoint, userId: 1, body: { a: 1 }, execute })
    ).toThrowError(expect.objectContaining({ status: 409, code: "idempotency_conflict" }));
  });
});

// ------------------------------------------------------------------
// Async wrapper (lib/mobile-api/people.ts)
// ------------------------------------------------------------------

describe("withIdempotencyAsync is scoped per user (R15)", () => {
  const endpoint = `POST /test/r15-async-${TAG}`;
  let runs = 0;
  const execute = async () => ({ status: 200, payload: { run: ++runs } });

  it("same user replays and 409s exactly as before", async () => {
    const key = newKey();
    const first = await withIdempotencyAsync({ key, endpoint, userId: 2, body: { b: 1 }, execute });
    expect(first.replayed).toBe(false);
    const retry = await withIdempotencyAsync({ key, endpoint, userId: 2, body: { b: 1 }, execute });
    expect(retry.replayed).toBe(true);
    expect((retry.payload as { run: number }).run).toBe((first.payload as { run: number }).run);
    await expect(
      withIdempotencyAsync({ key, endpoint, userId: 2, body: { b: 2 }, execute })
    ).rejects.toThrowError(expect.objectContaining({ status: 409, code: "idempotency_conflict" }));
  });

  it("a different user with the same key executes independently", async () => {
    const key = newKey();
    const mine = await withIdempotencyAsync({ key, endpoint, userId: 2, body: { b: 1 }, execute });
    const theirs = await withIdempotencyAsync({ key, endpoint, userId: 1, body: { b: 1 }, execute });
    expect(theirs.replayed).toBe(false);
    expect((theirs.payload as { run: number }).run).not.toBe(
      (mine.payload as { run: number }).run
    );
    // Different body cross-user: still no 409 for a fresh user row.
    const key2 = newKey();
    await withIdempotencyAsync({ key: key2, endpoint, userId: 2, body: { b: 1 }, execute });
    const fresh = await withIdempotencyAsync({
      key: key2,
      endpoint,
      userId: 1,
      body: { b: 7 },
      execute,
    });
    expect(fresh.replayed).toBe(false);
  });
});

// ------------------------------------------------------------------
// Upload routes (their own lookups)
// ------------------------------------------------------------------

const PDF_A = Buffer.from(
  "%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF"
);
const PDF_B = Buffer.from(
  "%PDF-1.4\n% r15 different bytes\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF"
);

function asFile(bytes: Buffer, name: string): File {
  return new NodeFile([new Uint8Array(bytes)], name, {
    type: "application/pdf",
  }) as unknown as File;
}

function uploadReq(
  url: string,
  key: string,
  file: File,
  fields: Record<string, string> = {}
): NextRequest {
  const form = new FormData();
  form.set("file", file);
  for (const [k, v] of Object.entries(fields)) form.set(k, v);
  return new NextRequest(url, {
    method: "POST",
    headers: { Origin: ORIGIN, "Idempotency-Key": key },
    body: form,
  });
}

async function docCount(portalId: number): Promise<number> {
  const rows = await db
    .select({ id: portalDocuments.id })
    .from(portalDocuments)
    .where(eq(portalDocuments.portalId, portalId));
  return rows.length;
}

async function itemCount(portalId: number): Promise<number> {
  const rows = await db
    .select({ id: portalItems.id })
    .from(portalItems)
    .where(eq(portalItems.portalId, portalId));
  return rows.length;
}

describe("documents upload route is scoped per user (R15)", () => {
  it("cross-user same key+file uploads independently; own retry replays", async () => {
    const portalId = await makePortal();
    const key = newKey();
    const url = `http://localhost/api/m/portals/${portalId}/documents`;

    authState.userId = 2;
    const first = await documentsPOST(
      uploadReq(url, key, asFile(PDF_A, "hotel-confirmation.pdf")),
      { params: { id: String(portalId) } }
    );
    expect(first.status).toBe(201);
    expect(first.headers.get("idempotency-replayed")).toBeNull();
    const firstJson = (await first.json()) as { document: { id: number } };
    expect(await docCount(portalId)).toBe(1);

    // Same key + same file, other user: a second document, no replay.
    authState.userId = 1;
    const second = await documentsPOST(
      uploadReq(url, key, asFile(PDF_A, "hotel-confirmation.pdf")),
      { params: { id: String(portalId) } }
    );
    expect(second.status).toBe(201);
    expect(second.headers.get("idempotency-replayed")).toBeNull();
    const secondJson = (await second.json()) as { document: { id: number } };
    expect(secondJson.document.id).not.toBe(firstJson.document.id);
    expect(await docCount(portalId)).toBe(2);

    // User 1's own retry replays user 1's document.
    const retry = await documentsPOST(
      uploadReq(url, key, asFile(PDF_A, "hotel-confirmation.pdf")),
      { params: { id: String(portalId) } }
    );
    expect(retry.status).toBe(201);
    expect(retry.headers.get("idempotency-replayed")).toBe("true");
    const retryJson = (await retry.json()) as { document: { id: number } };
    expect(retryJson.document.id).toBe(secondJson.document.id);
    expect(await docCount(portalId)).toBe(2);

    // User 2's own different-bytes reuse still 409s.
    authState.userId = 2;
    const conflict = await documentsPOST(
      uploadReq(url, key, asFile(PDF_B, "hotel-confirmation.pdf")),
      { params: { id: String(portalId) } }
    );
    expect(conflict.status).toBe(409);
    expect(await docCount(portalId)).toBe(2);
  });

  it("cross-user same key with different bytes does not 409", async () => {
    const portalId = await makePortal();
    const key = newKey();
    const url = `http://localhost/api/m/portals/${portalId}/documents`;

    authState.userId = 2;
    const first = await documentsPOST(
      uploadReq(url, key, asFile(PDF_A, "hotel-confirmation.pdf")),
      { params: { id: String(portalId) } }
    );
    expect(first.status).toBe(201);

    authState.userId = 1;
    const second = await documentsPOST(
      uploadReq(url, key, asFile(PDF_B, "hotel-confirmation.pdf")),
      { params: { id: String(portalId) } }
    );
    expect(second.status).toBe(201);
    expect(second.headers.get("idempotency-replayed")).toBeNull();
    expect(await docCount(portalId)).toBe(2);
  });
});

describe("wall upload route is scoped per user (R15)", () => {
  it("cross-user same key+file+title uploads independently; own retry replays", async () => {
    const portalId = await makePortal();
    const key = newKey();
    const url = `http://localhost/api/m/portals/${portalId}/items/upload`;
    const fields = { title: `R15 guide ${TAG}` };

    authState.userId = 2;
    const first = await wallUploadPOST(
      uploadReq(url, key, asFile(PDF_A, "guide.pdf"), fields),
      { params: { id: String(portalId) } }
    );
    expect(first.status).toBe(201);
    expect(first.headers.get("idempotency-replayed")).toBeNull();
    expect(await itemCount(portalId)).toBe(1);

    authState.userId = 1;
    const second = await wallUploadPOST(
      uploadReq(url, key, asFile(PDF_A, "guide.pdf"), fields),
      { params: { id: String(portalId) } }
    );
    expect(second.status).toBe(201);
    expect(second.headers.get("idempotency-replayed")).toBeNull();
    expect(await itemCount(portalId)).toBe(2);

    const retry = await wallUploadPOST(
      uploadReq(url, key, asFile(PDF_A, "guide.pdf"), fields),
      { params: { id: String(portalId) } }
    );
    expect(retry.status).toBe(201);
    expect(retry.headers.get("idempotency-replayed")).toBe("true");
    expect(await itemCount(portalId)).toBe(2);
  });
});

describe("desktop documents route is scoped per user (R15)", () => {
  it("cross-user same key+file uploads independently", async () => {
    const portalId = await makePortal();
    const key = newKey();
    const url = `http://localhost/api/portal/${portalId}/documents`;

    authState.userId = 2;
    const first = await desktopDocumentsPOST(
      uploadReq(url, key, asFile(PDF_A, "hotel-confirmation.pdf")),
      { params: { id: String(portalId) } }
    );
    expect(first.status).toBe(201);
    expect(await docCount(portalId)).toBe(1);

    authState.userId = 1;
    const second = await desktopDocumentsPOST(
      uploadReq(url, key, asFile(PDF_A, "hotel-confirmation.pdf")),
      { params: { id: String(portalId) } }
    );
    expect(second.status).toBe(201);
    expect(second.headers.get("idempotency-replayed")).toBeNull();
    expect(await docCount(portalId)).toBe(2);
  });
});

describe("MobileApiError shape (sanity)", () => {
  it("409 carries the idempotency_conflict code", () => {
    const err = new MobileApiError(409, "idempotency_conflict", "x");
    expect(err.status).toBe(409);
    expect(err.code).toBe("idempotency_conflict");
  });
});
