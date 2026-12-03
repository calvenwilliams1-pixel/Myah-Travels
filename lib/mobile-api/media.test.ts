// @vitest-environment node
// Mobile Photos tests (2026-11-30).
// Runs against the clone's real site.db like the other mobile-api
// suites; fixture cleanup deletes children first (no FK cascades).

import { describe, it, expect, afterAll, beforeAll, vi } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import { NextRequest } from "next/server";
import { eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { activityLog, idempotencyKeys, media, posts } from "@/drizzle/schema";
import { MobileApiError, withIdempotency } from "./index";
import {
  cleanCaption,
  getMediaDetailTx,
  getMediaWithUsage,
  parsePatchMedia,
  patchMediaComposite,
  type MobileMediaDetail,
} from "./media";
import { listItineraryPhotos } from "@/lib/media";

// Route tests: fake the session (requireAuth is lucia's job,
// tested elsewhere); Origin checks read SITE_URL at call time.
let mockUserId = 2;
vi.mock("@/lib/auth", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    requireAuth: async () => ({ id: mockUserId, username: "dev" }),
  };
});
process.env.SITE_URL = "https://mycaltravels.example.test";

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "mobile-media-"));
process.env.UPLOADS_DIR = tmpRoot;

const mediaIds: number[] = [];
const postIds: number[] = [];
const idemKeys: string[] = [];
const uniq = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

function tx<T>(fn: (tx: any) => T): T {
  return db.transaction(fn, { behavior: "immediate" });
}

async function seedPhoto(opts?: {
  folder?: string;
  category?: string | null;
  caption?: string | null;
  altText?: string | null;
  deletedAt?: string | null;
}): Promise<number> {
  const name = `mobilemedia${uniq().replace(/[^a-z0-9]/gi, "")}`.slice(0, 28);
  const filePath = `${opts?.folder ?? "itinerary-photos"}/${name}.webp`;
  const abs = path.join(tmpRoot, filePath);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, Buffer.from("fake-webp"));
  fs.writeFileSync(abs.replace(".webp", "-1100.webp"), Buffer.from("fake-webp"));
  const [row] = await db
    .insert(media)
    .values({
      filePath,
      fileName: `${name}.jpg`,
      fileType: "image/webp",
      fileSize: 100,
      folder: opts?.folder ?? "itinerary-photos",
      category: opts?.category === undefined ? "other" : opts.category,
      caption: opts?.caption ?? null,
      altText: opts?.altText ?? null,
      deletedAt: opts?.deletedAt ?? null,
    })
    .returning();
  mediaIds.push(row.id);
  return row.id;
}

function patch(id: number, body: unknown, userId = 2): MobileMediaDetail {
  const input = parsePatchMedia(body);
  const res = tx((t) => patchMediaComposite(t, id, input, userId));
  return (res.payload as { media: MobileMediaDetail }).media;
}

afterAll(async () => {
  if (postIds.length) {
    await db.delete(posts).where(inArray(posts.id, postIds));
  }
  if (mediaIds.length) {
    await db.delete(activityLog).where(inArray(activityLog.entityId, mediaIds));
    await db.delete(media).where(inArray(media.id, mediaIds));
  }
  if (idemKeys.length) {
    await db.delete(idempotencyKeys).where(inArray(idempotencyKeys.key, idemKeys));
  }
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

describe("parsePatchMedia", () => {
  it("cleans captions: NFC, controls stripped, trimmed, empty → null", () => {
    expect(parsePatchMedia({ caption: "  Hotel   Niwa  " }).caption).toBe("Hotel Niwa");
    expect(parsePatchMedia({ caption: "   " }).caption).toBeNull();
    expect(parsePatchMedia({ caption: null }).caption).toBeNull();
    expect(cleanCaption("Café")).toBe("Café"); // NFC composes
    expect(cleanCaption("abc")).toBe("abc");
    expect(cleanCaption("a b")).toBe("a b");
  });

  it("caps captions at 120 code points (astral chars count once)", () => {
    expect(parsePatchMedia({ caption: "é".repeat(120) }).caption).toHaveLength(120);
    expect(() => parsePatchMedia({ caption: "é".repeat(121) })).toThrowError(
      MobileApiError
    );
    // 120 emoji = 120 code points (240 UTF-16 units) — must pass.
    expect(parsePatchMedia({ caption: "😀".repeat(120) }).caption).toBe(
      "😀".repeat(120)
    );
    expect(() => parsePatchMedia({ caption: "😀".repeat(121) })).toThrowError(
      MobileApiError
    );
  });

  it("caps altText at 200 code points, empty → null", () => {
    expect(parsePatchMedia({ altText: "  " }).altText).toBeNull();
    expect(() => parsePatchMedia({ altText: "x".repeat(201) })).toThrowError(
      MobileApiError
    );
  });

  it("validates the category enum", () => {
    expect(parsePatchMedia({ category: "stays" }).category).toBe("stays");
    expect(parsePatchMedia({ category: "other" }).category).toBe("other");
    expect(() => parsePatchMedia({ category: "hotels" })).toThrowError(MobileApiError);
    expect(() => parsePatchMedia({ category: null })).toThrowError(MobileApiError);
  });

  it("rejects unknown keys and empty bodies", () => {
    expect(() => parsePatchMedia({ filePath: "x" })).toThrowError(MobileApiError);
    expect(() => parsePatchMedia({})).toThrowError(MobileApiError);
    expect(() => parsePatchMedia({ hidden: "yes" })).toThrowError(MobileApiError);
  });
});

describe("patchMediaComposite", () => {
  it("scope guard: non-itinerary rows and missing ids are 404", async () => {
    const brandId = await seedPhoto({ folder: "brand" });
    const generalId = await seedPhoto({ folder: "general" });
    for (const id of [brandId, generalId, 999999999]) {
      expect(() => patch(id, { caption: "x" })).toThrowError(
        expect.objectContaining({ status: 404 })
      );
    }
  });

  it("hidden rows stay editable; restore returns them to the default list", async () => {
    const id = await seedPhoto({ deletedAt: new Date().toISOString() });
    const edited = patch(id, { caption: "Still editable" });
    expect(edited.label).toBe("Still editable");
    expect(edited.hidden).toBe(true);

    const restored = patch(id, { hidden: false });
    expect(restored.hidden).toBe(false);
    const list = await listItineraryPhotos({ limit: 48 });
    expect(list.items.some((i) => i.id === id)).toBe(true);
  });

  it("hide sets deletedAt; file survives; hiddenTotal tracks it", async () => {
    const id = await seedPhoto({});
    const before = await listItineraryPhotos({ limit: 1 });
    const hidden = patch(id, { hidden: true });
    expect(hidden.hidden).toBe(true);

    const row = await db.select().from(media).where(eq(media.id, id)).get();
    expect(row!.deletedAt).not.toBeNull();
    expect(fs.existsSync(path.join(tmpRoot, row!.filePath))).toBe(true);

    const after = await listItineraryPhotos({ limit: 1 });
    expect(after.hiddenTotal).toBe(before.hiddenTotal + 1);
    expect(after.items.some((i) => i.id === id)).toBe(false);

    const hiddenList = await listItineraryPhotos({ limit: 48, hiddenOnly: true });
    expect(hiddenList.items.some((i) => i.id === id)).toBe(true);
  });

  it("category writes the slug, including explicit other over NULL", async () => {
    const id = await seedPhoto({ category: null });
    patch(id, { category: "other" });
    const row = await db.select().from(media).where(eq(media.id, id)).get();
    expect(row!.category).toBe("other");
  });

  it("writes activity log rows (update / hide / restore), only on change", async () => {
    const id = await seedPhoto({});
    patch(id, { caption: "Logged" });
    patch(id, { caption: "Logged" }); // no-op — no second row
    patch(id, { hidden: true });
    patch(id, { hidden: false });

    const rows = await db
      .select()
      .from(activityLog)
      .where(eq(activityLog.entityId, id));
    const mine = rows.filter((r) => r.entityType === "media");
    expect(mine.map((r) => r.actionType)).toEqual(["update", "hide", "restore"]);
    expect(JSON.parse(mine[0].details!).via).toBe("m");
  });

  it("alt in the payload is explicit-only: caption and fileName never leak (R6)", async () => {
    const withAlt = await seedPhoto({ altText: "Real alt", caption: "Label" });
    expect(tx((t) => getMediaDetailTx(t, withAlt)).alt).toBe("Real alt");
    const withCaption = await seedPhoto({ caption: "Label only" });
    const captionDetail = tx((t) => getMediaDetailTx(t, withCaption));
    expect(captionDetail.alt).toBeNull();
    // The label itself still reaches the admin detail payload.
    expect(captionDetail.label).toBe("Label only");
    const bare = await seedPhoto({});
    expect(tx((t) => getMediaDetailTx(t, bare)).alt).toBeNull();
    const emptyAlt = await seedPhoto({ altText: "", caption: "Label" });
    expect(tx((t) => getMediaDetailTx(t, emptyAlt)).alt).toBeNull();
  });

  it("picker list alt is explicit-only too, so a pick stores no caption as imageAlt (R6)", async () => {
    const withAlt = await seedPhoto({ altText: "Real alt", caption: "Label" });
    const withCaption = await seedPhoto({ caption: "Label only" });
    const bare = await seedPhoto({});
    const list = await listItineraryPhotos({ limit: 48 });
    const byId = new Map(list.items.map((i) => [i.id, i]));
    expect(byId.get(withAlt)?.alt).toBe("Real alt");
    expect(byId.get(withCaption)?.alt).toBeNull();
    expect(byId.get(withCaption)?.label).toBe("Label only");
    expect(byId.get(bare)?.alt).toBeNull();
  });
});

describe("PATCH /api/m/media/[id] route", () => {
  let PATCH: typeof import("@/app/api/m/media/[id]/route").PATCH;

  beforeAll(async () => {
    ({ PATCH } = await import("@/app/api/m/media/[id]/route"));
  });

  function req(id: number, body: unknown, headers: Record<string, string> = {}) {
    return new NextRequest(`http://localhost/api/m/media/${id}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://mycaltravels.example.test",
        "Idempotency-Key": crypto.randomUUID(),
        ...headers,
      },
      body: JSON.stringify(body),
    });
  }

  it("rejects a missing/wrong Origin with 403", async () => {
    const id = await seedPhoto({});
    const noOrigin = new NextRequest(`http://localhost/api/m/media/${id}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": crypto.randomUUID(),
      },
      body: JSON.stringify({ caption: "x" }),
    });
    expect((await PATCH(noOrigin, { params: { id: String(id) } })).status).toBe(403);
    const wrong = req(id, { caption: "x" }, { Origin: "https://evil.example" });
    expect((await PATCH(wrong, { params: { id: String(id) } })).status).toBe(403);
  });

  it("rejects a missing Idempotency-Key with 400", async () => {
    const id = await seedPhoto({});
    const r = new NextRequest(`http://localhost/api/m/media/${id}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://mycaltravels.example.test",
      },
      body: JSON.stringify({ caption: "x" }),
    });
    expect((await PATCH(r, { params: { id: String(id) } })).status).toBe(400);
  });

  it("happy path returns the updated detail", async () => {
    const id = await seedPhoto({});
    const res = await PATCH(req(id, { caption: "Route label" }), {
      params: { id: String(id) },
    });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.media.label).toBe("Route label");
    expect(data.media.hidden).toBe(false);
  });

  it("idempotent replay: same key + body replays, one activity row", async () => {
    const id = await seedPhoto({});
    const key = crypto.randomUUID();
    idemKeys.push(key);
    const first = await PATCH(req(id, { caption: "Once" }, { "Idempotency-Key": key }), {
      params: { id: String(id) },
    });
    const second = await PATCH(req(id, { caption: "Once" }, { "Idempotency-Key": key }), {
      params: { id: String(id) },
    });
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(second.headers.get("Idempotency-Replayed")).toBe("true");
    const rows = await db
      .select()
      .from(activityLog)
      .where(eq(activityLog.entityId, id));
    expect(rows.filter((r) => r.entityType === "media")).toHaveLength(1);
  });

  it("rate limit: the 61st PATCH in a minute is 429", async () => {
    mockUserId = 987654; // fresh bucket, away from other tests
    try {
      const id = await seedPhoto({});
      let lastStatus = 0;
      for (let i = 0; i < 61; i++) {
        const res = await PATCH(req(id, { caption: `n${i}` }), {
          params: { id: String(id) },
        });
        lastStatus = res.status;
        if (i < 60) expect(res.status).toBe(200);
      }
      expect(lastStatus).toBe(429);
    } finally {
      mockUserId = 2;
    }
  });
});

describe("withIdempotency replay at the composite level", () => {
  it("same key + different body is a 409 conflict", async () => {
    const id = await seedPhoto({});
    const key = crypto.randomUUID();
    idemKeys.push(key);
    const run = (body: unknown) =>
      withIdempotency({
        key,
        endpoint: `PATCH /api/m/media/${id}`,
        userId: 2,
        body,
        execute: (t) => patchMediaComposite(t, id, parsePatchMedia(body), 2),
      });
    expect(run({ caption: "A" }).replayed).toBe(false);
    expect(() => run({ caption: "B" })).toThrowError(
      expect.objectContaining({ status: 409 })
    );
  });
});

describe("getMediaWithUsage (v1.1)", () => {
  it("unreferenced photo: count 0, detail present", async () => {
    const id = await seedPhoto({ caption: "Lonely" });
    const { media: detail, usage } = await getMediaWithUsage(id);
    expect(detail.id).toBe(id);
    expect(detail.label).toBe("Lonely");
    expect(usage.count).toBe(0);
    expect(usage.refs).toEqual([]);
  });

  it("counts a published post referencing the photo (variant form too)", async () => {
    const id = await seedPhoto({});
    const row = await db.select().from(media).where(eq(media.id, id)).get();
    const [post] = await db
      .insert(posts)
      .values({
        title: "Usage fixture",
        slug: `usage-fixture-${uniq()}`,
        status: "published",
        content: JSON.stringify([
          { type: "image", data: { url: `/api/uploads/${row!.filePath}` } },
        ]),
      })
      .returning();
    postIds.push(post.id);

    const { usage } = await getMediaWithUsage(id);
    expect(usage.count).toBe(1);
    expect(usage.refs[0].kind).toBe("post");
    expect(usage.refs[0].id).toBe(post.id);
  });

  it("soft-deleted posts do not count", async () => {
    const id = await seedPhoto({});
    const row = await db.select().from(media).where(eq(media.id, id)).get();
    const [post] = await db
      .insert(posts)
      .values({
        title: "Deleted usage fixture",
        slug: `usage-deleted-${uniq()}`,
        status: "published",
        deletedAt: new Date().toISOString(),
        content: JSON.stringify([
          { type: "image", data: { url: `/api/uploads/${row!.filePath}` } },
        ]),
      })
      .returning();
    postIds.push(post.id);

    const { usage } = await getMediaWithUsage(id);
    expect(usage.count).toBe(0);
  });

  it("scope guard: brand rows and missing ids are 404", async () => {
    const brandId = await seedPhoto({ folder: "brand" });
    await expect(getMediaWithUsage(brandId)).rejects.toMatchObject({ status: 404 });
    await expect(getMediaWithUsage(999999999)).rejects.toMatchObject({ status: 404 });
  });

  it("hidden rows still report usage", async () => {
    const id = await seedPhoto({ deletedAt: new Date().toISOString() });
    const { media: detail, usage } = await getMediaWithUsage(id);
    expect(detail.hidden).toBe(true);
    expect(usage.count).toBe(0);
  });
});

describe("GET /api/m/media/[id] route (v1.1)", () => {
  it("returns { media, usage } for a library photo", async () => {
    const { GET } = await import("@/app/api/m/media/[id]/route");
    const id = await seedPhoto({ caption: "Route usage" });
    const res = await GET(new NextRequest(`http://localhost/api/m/media/${id}`), {
      params: { id: String(id) },
    });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.media.id).toBe(id);
    expect(data.usage.count).toBe(0);
    expect(Array.isArray(data.usage.refs)).toBe(true);
  });

  it("404s a non-library row", async () => {
    const { GET } = await import("@/app/api/m/media/[id]/route");
    const brandId = await seedPhoto({ folder: "brand" });
    const res = await GET(new NextRequest(`http://localhost/api/m/media/${brandId}`), {
      params: { id: String(brandId) },
    });
    expect(res.status).toBe(404);
  });
});

describe("POST /api/m/itinerary-photos category override (v1.2)", () => {
  // lib/itinerary-photos captures UPLOADS_DIR at import time, and
  // this file's static graph already loads it (via lib/itineraries)
  // before the env assignment above runs — so uploads land under
  // the module's own root. Assert via resolvePhoto (same root)
  // and unlink the files under both candidate roots afterwards.
  let POST: typeof import("@/app/api/m/itinerary-photos/route").POST;
  let resolvePhoto: typeof import("@/lib/itinerary-photos").resolvePhoto;
  const uploadedPaths: string[] = [];
  beforeAll(async () => {
    ({ POST } = await import("@/app/api/m/itinerary-photos/route"));
    ({ resolvePhoto } = await import("@/lib/itinerary-photos"));
  });
  afterAll(() => {
    const roots = [tmpRoot, path.join(process.cwd(), "data", "uploads")];
    for (const p of uploadedPaths) {
      const variants = [
        p,
        p.replace(".webp", "-2400.webp"),
        p.replace(".webp", "-1100.webp"),
        p.replace(".webp", "-320.webp"),
      ];
      for (const root of roots) {
        for (const v of variants) fs.rmSync(path.join(root, v), { force: true });
      }
    }
  });

  async function upload(fields: Record<string, string>) {
    const sharp = (await import("sharp")).default;
    const jpeg = await sharp({
      create: { width: 64, height: 48, channels: 3, background: { r: 90, g: 60, b: 30 } },
    })
      .jpeg()
      .toBuffer();
    const form = new FormData();
    form.append("file", new File([new Uint8Array(jpeg)], "v12.jpg", { type: "image/jpeg" }));
    for (const [k, v] of Object.entries(fields)) form.append(k, v);
    const key = crypto.randomUUID();
    idemKeys.push(key);
    return POST(
      new NextRequest("http://localhost/api/m/itinerary-photos", {
        method: "POST",
        headers: {
          Origin: "https://mycaltravels.example.test",
          "Idempotency-Key": key,
        },
        body: form,
      })
    );
  }

  it("explicit category beats the kind mapping; response carries the id", async () => {
    const res = await upload({ kind: "segment:activity", category: "stays" });
    expect(res.status).toBe(201);
    const data = await res.json();
    expect(typeof data.id).toBe("number");
    expect(data.id).toBeGreaterThan(0);
    mediaIds.push(data.id);
    const row = await db.select().from(media).where(eq(media.id, data.id)).get();
    // kind segment:activity would map to sights-activities.
    expect(row!.category).toBe("stays");
    uploadedPaths.push(row!.filePath);
    expect(resolvePhoto(row!.filePath)).not.toBeNull();
  });

  it("unknown category is 422 and stores nothing", async () => {
    const before = await db.select().from(media);
    const res = await upload({ category: "hotels" });
    expect(res.status).toBe(422);
    const after = await db.select().from(media);
    expect(after.length).toBe(before.length);
  });

  it("no category: kind mapping still decides; no kind: other", async () => {
    const res1 = await upload({ kind: "stay", label: "V12 Hotel" });
    expect(res1.status).toBe(201);
    const d1 = await res1.json();
    mediaIds.push(d1.id);
    const row1 = await db.select().from(media).where(eq(media.id, d1.id)).get();
    expect(row1!.category).toBe("stays");
    expect(row1!.caption).toBe("V12 Hotel");
    uploadedPaths.push(row1!.filePath);

    const res2 = await upload({});
    expect(res2.status).toBe(201);
    const d2 = await res2.json();
    mediaIds.push(d2.id);
    const row2 = await db.select().from(media).where(eq(media.id, d2.id)).get();
    expect(row2!.category).toBe("other");
    expect(row2!.caption).toBeNull();
    uploadedPaths.push(row2!.filePath);
  });
});
