// @vitest-environment node
// Photo hashtags tests (Hashtags build Slice 1, 2026-12-01).
// Runs against the clone's real site.db like the other
// mobile-api suites; fixtures are tagged + cleaned up, existing
// rows are never mutated.

import { describe, it, expect, afterAll, beforeAll, vi } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import { NextRequest } from "next/server";
import { eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { activityLog, idempotencyKeys, media, mediaTags } from "@/drizzle/schema";
import { MobileApiError, withIdempotency } from "./index";
import {
  getMediaDetailTx,
  getMediaWithUsage,
  listPhotoTagCounts,
  normalisePhotoTags,
  parsePatchMedia,
  patchMediaComposite,
  type MobileMediaDetail,
} from "./media";
import { listItineraryPhotos } from "@/lib/media";

let mockUserId = 2;
vi.mock("@/lib/auth", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    requireAuth: async () => ({ id: mockUserId, username: "dev" }),
  };
});
process.env.SITE_URL = "https://mycaltravels.example.test";

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "mobile-media-tags-"));
process.env.UPLOADS_DIR = tmpRoot;

const mediaIds: number[] = [];
const idemKeys: string[] = [];
const uniq = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
// Unique tag namespace per run so counts never collide with
// other suites or leftover rows.
const NS = `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

function tx<T>(fn: (tx: any) => T): T {
  return db.transaction(fn, { behavior: "immediate" });
}

async function seedPhoto(opts?: {
  folder?: string;
  category?: string | null;
  caption?: string | null;
  deletedAt?: string | null;
}): Promise<number> {
  const name = `mediatags${uniq().replace(/[^a-z0-9]/gi, "")}`.slice(0, 28);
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

function tagsOf(id: number): string[] {
  return tx((t) => getMediaDetailTx(t, id)).tags;
}

afterAll(async () => {
  if (mediaIds.length) {
    await db.delete(mediaTags).where(inArray(mediaTags.mediaId, mediaIds));
    await db.delete(activityLog).where(inArray(activityLog.entityId, mediaIds));
    await db.delete(media).where(inArray(media.id, mediaIds));
  }
  if (idemKeys.length) {
    await db.delete(idempotencyKeys).where(inArray(idempotencyKeys.key, idemKeys));
  }
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

describe("normalisePhotoTags", () => {
  it("normalizes like the post-tag normalizer", () => {
    expect(normalisePhotoTags(["#Japan"])).toEqual(["japan"]);
    expect(normalisePhotoTags([" Beach "])).toEqual(["beach"]);
    expect(normalisePhotoTags(["new york"])).toEqual(["new-york"]);
    expect(normalisePhotoTags(["New  York"])).toEqual(["new-york"]);
    expect(normalisePhotoTags(["kyoto-2026"])).toEqual(["kyoto-2026"]);
    // Hyphens pass through untouched (same as post tags).
    expect(normalisePhotoTags(["--a--"])).toEqual(["--a--"]);
  });

  it("dedupes silently after normalization", () => {
    expect(normalisePhotoTags(["beach", "Beach", "#beach", " BEACH "])).toEqual([
      "beach",
    ]);
  });

  it("rejects empty and disallowed input with 400 fields.tags[i]", () => {
    for (const bad of ["", "   ", "#", "#a#b", "beach🏖", "kyōto", "a/b", "a.b"]) {
      try {
        normalisePhotoTags(["ok", bad]);
        expect.unreachable(`should reject ${JSON.stringify(bad)}`);
      } catch (err) {
        expect(err).toBeInstanceOf(MobileApiError);
        const e = err as MobileApiError;
        expect(e.status).toBe(400);
        expect(e.fields?.["tags[1]"]).toBeTruthy();
      }
    }
  });

  it("caps tag length at 30 post-normalize", () => {
    expect(normalisePhotoTags(["a".repeat(30)])).toEqual(["a".repeat(30)]);
    expect(() => normalisePhotoTags(["a".repeat(31)])).toThrowError(
      expect.objectContaining({ status: 400 })
    );
    // Spaces become hyphens before the cap applies.
    expect(() =>
      normalisePhotoTags([`${"a".repeat(15)} ${"b".repeat(15)}`])
    ).toThrowError(expect.objectContaining({ status: 400 }));
  });

  it("caps at 10 tags per photo (after dedupe)", () => {
    const ten = Array.from({ length: 10 }, (_, i) => `tag${i}`);
    expect(normalisePhotoTags(ten)).toHaveLength(10);
    expect(normalisePhotoTags([...ten, "TAG0"])).toHaveLength(10);
    try {
      normalisePhotoTags([...ten, "tag10"]);
      expect.unreachable("11 tags should reject");
    } catch (err) {
      const e = err as MobileApiError;
      expect(e.status).toBe(400);
      expect(e.fields?.tags).toBeTruthy();
    }
  });

  it("parsePatchMedia normalizes tags; [] is a valid clear", () => {
    expect(parsePatchMedia({ tags: ["#Japan", "Beach"] }).tags).toEqual([
      "japan",
      "beach",
    ]);
    expect(parsePatchMedia({ tags: [] }).tags).toEqual([]);
    expect(() => parsePatchMedia({ tags: ["ok", "no!"] })).toThrowError(
      expect.objectContaining({ status: 400 })
    );
    expect(() => parsePatchMedia({ tags: "japan" })).toThrowError(MobileApiError);
  });
});

describe("PATCH tags (composite)", () => {
  it("scope guard: non-itinerary rows can't be tagged (404)", async () => {
    const brandId = await seedPhoto({ folder: "brand" });
    expect(() => patch(brandId, { tags: ["x"] })).toThrowError(
      expect.objectContaining({ status: 404 })
    );
    const rows = await db
      .select()
      .from(mediaTags)
      .where(eq(mediaTags.mediaId, brandId));
    expect(rows).toHaveLength(0);
  });

  it("whole-array replace; payload carries sorted tags", async () => {
    const id = await seedPhoto({});
    const first = patch(id, { tags: ["#Zebra", "apple"] });
    expect(first.tags).toEqual(["apple", "zebra"]);
    const second = patch(id, { tags: ["only"] });
    expect(second.tags).toEqual(["only"]);
    expect(tagsOf(id)).toEqual(["only"]);
  });

  it("[] clears all tags", async () => {
    const id = await seedPhoto({});
    patch(id, { tags: ["a", "b"] });
    expect(patch(id, { tags: [] }).tags).toEqual([]);
    expect(tagsOf(id)).toEqual([]);
  });

  it("idempotent: same tags twice = one activity row; diff is logged", async () => {
    const id = await seedPhoto({});
    patch(id, { tags: ["one", "two"] });
    patch(id, { tags: ["two", "one"] }); // same set, other order — no-op
    patch(id, { tags: ["one"] });
    const rows = await db
      .select()
      .from(activityLog)
      .where(eq(activityLog.entityId, id));
    const mine = rows.filter((r) => r.entityType === "media");
    expect(mine).toHaveLength(2);
    const first = JSON.parse(mine[0].details!);
    expect(first.changes).toContainEqual({
      field: "tags",
      from: [],
      to: ["one", "two"],
    });
    const second = JSON.parse(mine[1].details!);
    expect(second.changes).toContainEqual({
      field: "tags",
      from: ["one", "two"],
      to: ["one"],
    });
  });

  it("tags survive hide and put-back", async () => {
    const id = await seedPhoto({});
    patch(id, { tags: ["keepme"] });
    patch(id, { hidden: true });
    expect(tagsOf(id)).toEqual(["keepme"]);
    patch(id, { hidden: false });
    expect(tagsOf(id)).toEqual(["keepme"]);
  });

  it("getMediaWithUsage detail includes tags", async () => {
    const id = await seedPhoto({});
    patch(id, { tags: ["usage-tag"] });
    const { media: detail } = await getMediaWithUsage(id);
    expect(detail.tags).toEqual(["usage-tag"]);
  });
});

describe("listItineraryPhotos tag filtering", () => {
  it("?tag= is exact: japan does not match japan-trip", async () => {
    const a = await seedPhoto({});
    const b = await seedPhoto({});
    patch(a, { tags: [`${NS}-japan`] });
    patch(b, { tags: [`${NS}-japan-trip`] });
    const list = await listItineraryPhotos({ tag: `${NS}-japan`, limit: 48 });
    const ids = list.items.map((i) => i.id);
    expect(ids).toContain(a);
    expect(ids).not.toContain(b);
    expect(list.items.find((i) => i.id === a)?.tags).toEqual([`${NS}-japan`]);
  });

  it("tag AND category compose", async () => {
    const stays = await seedPhoto({ category: "stays" });
    const food = await seedPhoto({ category: "food" });
    patch(stays, { tags: [`${NS}-compose`] });
    patch(food, { tags: [`${NS}-compose`] });
    const list = await listItineraryPhotos({
      tag: `${NS}-compose`,
      category: "stays",
      limit: 48,
    });
    const ids = list.items.map((i) => i.id);
    expect(ids).toContain(stays);
    expect(ids).not.toContain(food);
  });

  it("cursor stability: multi-tag photos never duplicate or skip", async () => {
    const seeded: number[] = [];
    for (let i = 0; i < 5; i++) {
      const id = await seedPhoto({});
      patch(id, {
        tags:
          i % 2 === 0
            ? [`${NS}-cursor`, `${NS}-extra-${i}`, `${NS}-more-${i}`]
            : [`${NS}-cursor`],
      });
      seeded.push(id);
    }
    const seen: number[] = [];
    let cursor: number | null = null;
    for (let page = 0; page < 5; page++) {
      const list = await listItineraryPhotos({
        tag: `${NS}-cursor`,
        limit: 2,
        cursor,
      });
      seen.push(...list.items.map((i) => i.id));
      cursor = list.nextCursor;
      if (cursor === null) break;
    }
    expect(seen).toEqual([...seeded].sort((x, y) => y - x));
    expect(new Set(seen).size).toBe(5);
  });

  it("q matches tags, with or without the leading #", async () => {
    const id = await seedPhoto({ caption: "Unrelated label" });
    patch(id, { tags: [`${NS}-searchable`] });
    for (const q of [`${NS}-searchable`, `#${NS}-searchable`, "searchable"]) {
      const list = await listItineraryPhotos({ q, limit: 48 });
      expect(list.items.map((i) => i.id)).toContain(id);
    }
  });

  it("q LIKE metacharacters are escaped in the tag branch", async () => {
    const id = await seedPhoto({});
    patch(id, { tags: [`${NS}-a-b`] });
    // "_" unescaped would match the hyphen in "a-b"; escaped it
    // must not.
    const underscore = await listItineraryPhotos({ q: `${NS}-a_b`, limit: 48 });
    expect(underscore.items.map((i) => i.id)).not.toContain(id);
    // "%" alone must not match everything.
    const percent = await listItineraryPhotos({ q: "%", limit: 48 });
    expect(percent.items.map((i) => i.id)).not.toContain(id);
  });

  it("picker regression: untagged items carry tags: [] and nothing else changed", async () => {
    const id = await seedPhoto({ caption: "Plain picker photo" });
    const list = await listItineraryPhotos({ q: "Plain picker photo", limit: 48 });
    const item = list.items.find((i) => i.id === id);
    expect(item).toBeDefined();
    expect(item!.tags).toEqual([]);
    // folderId/folderName added by parity fix slice F (additive,
    // like tags before them — pickers ignore unknown fields).
    expect(Object.keys(item!).sort()).toEqual(
      ["alt", "category", "folderId", "folderName", "id", "label", "path", "tags", "thumbPath"].sort()
    );
    expect(item!.folderId).toBeNull();
    expect(item!.folderName).toBeNull();
  });

  it("propertyItems still match by property name (tags additive)", async () => {
    const id = await seedPhoto({ category: "stays", caption: "Hotel Niwa Tokyo" });
    patch(id, { tags: [`${NS}-prop`] });
    const list = await listItineraryPhotos({
      property: "Hotel Niwa Tokyo",
      limit: 48,
    });
    const item = list.propertyItems.find((i) => i.id === id);
    expect(item).toBeDefined();
    expect(item!.tags).toEqual([`${NS}-prop`]);
  });
});

describe("listPhotoTagCounts", () => {
  it("counts visible photos only, most-used first", async () => {
    const a = await seedPhoto({});
    const b = await seedPhoto({});
    const hidden = await seedPhoto({ deletedAt: new Date().toISOString() });
    patch(a, { tags: [`${NS}-counted`, `${NS}-solo`] });
    patch(b, { tags: [`${NS}-counted`] });
    patch(hidden, { tags: [`${NS}-counted`, `${NS}-hidden-only`] });

    const counts = await listPhotoTagCounts();
    const byTag = new Map(counts.map((c) => [c.tag, c.count]));
    expect(byTag.get(`${NS}-counted`)).toBe(2);
    expect(byTag.get(`${NS}-solo`)).toBe(1);
    expect(byTag.has(`${NS}-hidden-only`)).toBe(false);

    // Most-used first: counted (2) ranks ahead of solo (1).
    const order = counts.map((c) => c.tag);
    expect(order.indexOf(`${NS}-counted`)).toBeLessThan(
      order.indexOf(`${NS}-solo`)
    );
  });
});

describe("routes", () => {
  let PATCH: typeof import("@/app/api/m/media/[id]/route").PATCH;
  let GET_LIST: typeof import("@/app/api/m/media/route").GET;
  let GET_TAGS: typeof import("@/app/api/m/media/tags/route").GET;

  beforeAll(async () => {
    ({ PATCH } = await import("@/app/api/m/media/[id]/route"));
    ({ GET: GET_LIST } = await import("@/app/api/m/media/route"));
    ({ GET: GET_TAGS } = await import("@/app/api/m/media/tags/route"));
  });

  function patchReq(id: number, body: unknown, key = crypto.randomUUID()) {
    idemKeys.push(key);
    return new NextRequest(`http://localhost/api/m/media/${id}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://mycaltravels.example.test",
        "Idempotency-Key": key,
      },
      body: JSON.stringify(body),
    });
  }

  it("PATCH route: tags save + replay with a differently-cased body", async () => {
    const id = await seedPhoto({});
    const key = crypto.randomUUID();
    const first = await PATCH(patchReq(id, { tags: ["#Japan"] }, key), {
      params: { id: String(id) },
    });
    expect(first.status).toBe(200);
    expect((await first.json()).media.tags).toEqual(["japan"]);
    // Same key, same normalized body → replay, not 409.
    const second = await PATCH(patchReq(id, { tags: ["japan"] }, key), {
      params: { id: String(id) },
    });
    expect(second.status).toBe(200);
    expect(second.headers.get("Idempotency-Replayed")).toBe("true");
  });

  it("PATCH route: invalid tag → 400 with fields.tags[i]", async () => {
    const id = await seedPhoto({});
    const res = await PATCH(patchReq(id, { tags: ["fine", "no!"] }), {
      params: { id: String(id) },
    });
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error.fields["tags[1]"]).toBeTruthy();
    expect(tagsOf(id)).toEqual([]);
  });

  it("GET list route: ?tag= filters (normalized, # ok)", async () => {
    const id = await seedPhoto({});
    patch(id, { tags: [`${NS}-route`] });
    const res = await GET_LIST(
      new NextRequest(
        `http://localhost/api/m/media?tag=${encodeURIComponent(`#${NS}-route`.toUpperCase())}&limit=48`
      )
    );
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.items.map((i: { id: number }) => i.id)).toContain(id);
  });

  it("GET tags route: { tags: [{tag, count}] }", async () => {
    const id = await seedPhoto({});
    patch(id, { tags: [`${NS}-endpoint`] });
    const res = await GET_TAGS();
    expect(res.status).toBe(200);
    const data = await res.json();
    const mine = (data.tags as { tag: string; count: number }[]).find(
      (t) => t.tag === `${NS}-endpoint`
    );
    expect(mine?.count).toBe(1);
  });

  it("withIdempotency: same key + different tags is a 409", async () => {
    const id = await seedPhoto({});
    const key = crypto.randomUUID();
    idemKeys.push(key);
    const run = (body: unknown) =>
      withIdempotency({
        key,
        endpoint: `PATCH /api/m/media/${id}`,
        userId: 2,
        body: parsePatchMedia(body),
        execute: (t) => patchMediaComposite(t, id, parsePatchMedia(body), 2),
      });
    expect(run({ tags: ["a"] }).replayed).toBe(false);
    expect(() => run({ tags: ["b"] })).toThrowError(
      expect.objectContaining({ status: 409 })
    );
  });
});
