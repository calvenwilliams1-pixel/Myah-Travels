import fs from "fs";
import os from "os";
import path from "path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

// Point uploads at a temp dir before any module reads UPLOADS_DIR.
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "media-like-escape-"));
process.env.UPLOADS_DIR = tmpRoot;

// The /api/media route test needs a signed-in admin; everything else
// in @/lib/auth stays real. requireAuth must be overridden too: the
// real one calls the module-internal getCurrentUser, which a mocked
// export cannot intercept.
const TEST_USER = {
  id: 2,
  username: "dev",
  isActive: true,
  hasCompletedSetup: true,
  mustChangePassword: false,
};
vi.mock("@/lib/auth", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    getCurrentUser: async () => TEST_USER,
    requireAuth: async () => TEST_USER,
  };
});

let db: typeof import("@/lib/db").db;
let schema: typeof import("@/drizzle/schema");
let mediaLib: typeof import("@/lib/media");
let mediaGET: typeof import("@/app/api/media/route").GET;
let eq: typeof import("drizzle-orm").eq;

const TAG = `likeesc-${Date.now()}`;
const UNDER_PATH = `itinerary-photos/${TAG}-under_score.webp`;
const PLAIN_PATH = `itinerary-photos/${TAG}-plain.webp`;
const PCT_PATH = `itinerary-photos/${TAG}-pct%name.webp`;

const cleanup = {
  postIds: [] as number[],
  mediaIds: [] as number[],
  settingKeys: [] as string[],
};

let underMediaId = 0;
let plainMediaId = 0;
let pctMediaId = 0;
let staysMediaId = 0;

async function insertPost(title: string, slug: string, embeddedPath: string) {
  const [post] = await db
    .insert(schema.posts)
    .values({
      title,
      slug,
      content: JSON.stringify([
        { type: "image", data: { url: `/api/uploads/${embeddedPath}` } },
      ]),
      status: "published",
    })
    .returning();
  cleanup.postIds.push(post.id);
  return post;
}

async function insertMedia(filePath: string, fileName: string, caption: string, category = "other") {
  const [row] = await db
    .insert(schema.media)
    .values({
      filePath,
      fileName,
      fileType: "image/webp",
      fileSize: 100,
      folder: "itinerary-photos",
      caption,
      isLibrary: true,
      category,
    })
    .returning();
  cleanup.mediaIds.push(row.id);
  return row;
}

beforeAll(async () => {
  ({ db } = await import("@/lib/db"));
  schema = await import("@/drizzle/schema");
  mediaLib = await import("@/lib/media");
  ({ GET: mediaGET } = await import("@/app/api/media/route"));
  ({ eq } = await import("drizzle-orm"));

  const under = await insertMedia(UNDER_PATH, `${TAG}-under_score.webp`, `${TAG} beach_house view`);
  underMediaId = under.id;
  const plain = await insertMedia(PLAIN_PATH, `${TAG}-plain.webp`, `${TAG} beachhouse view`);
  plainMediaId = plain.id;
  const pct = await insertMedia(PCT_PATH, `${TAG}-pct%name.webp`, `${TAG} 100%_done view`);
  pctMediaId = pct.id;
  const stays = await insertMedia(
    `itinerary-photos/${TAG}-stays.webp`,
    `${TAG}-stays.webp`,
    "Beach_house Inn r52t",
    "stays"
  );
  staysMediaId = stays.id;
  // Wildcard decoy for the % search: must never match a literal %_ query.
  await insertMedia(
    `itinerary-photos/${TAG}-decoy.webp`,
    `${TAG}-decoy.webp`,
    `${TAG} 100Xdone view`
  );

  await insertPost(`${TAG} under post`, `${TAG}-under`, UNDER_PATH);
  await insertPost(`${TAG} plain post`, `${TAG}-plain`, PLAIN_PATH);
  await insertPost(`${TAG} pct post`, `${TAG}-pct`, PCT_PATH);
  // Decoys: _ and % acting as wildcards would match these; escaped
  // patterns must not.
  await insertPost(
    `${TAG} under decoy`,
    `${TAG}-under-decoy`,
    `itinerary-photos/${TAG}-underXscore.webp`
  );
  await insertPost(
    `${TAG} pct decoy`,
    `${TAG}-pct-decoy`,
    `itinerary-photos/${TAG}-pctXname.webp`
  );

  const settingKey = `${TAG}_setting`;
  await db.insert(schema.settings).values({
    key: settingKey,
    value: JSON.stringify({ photo: UNDER_PATH }),
  });
  cleanup.settingKeys.push(settingKey);
});

afterAll(async () => {
  for (const id of cleanup.postIds) {
    await db.delete(schema.posts).where(eq(schema.posts.id, id));
  }
  for (const key of cleanup.settingKeys) {
    await db.delete(schema.settings).where(eq(schema.settings.key, key));
  }
  for (const id of cleanup.mediaIds) {
    await db.delete(schema.media).where(eq(schema.media.id, id));
  }
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

describe("findMediaReferences LIKE escape (pass4-uploads R1)", () => {
  it("counts a post-content reference to an underscore path", async () => {
    const refs = await mediaLib.findMediaReferences(UNDER_PATH);
    const postLabels = refs.filter((r) => r.kind === "post").map((r) => r.label);
    expect(postLabels).toContain(`Post: ${TAG} under post`);
  });

  it("counts a settings reference to an underscore path", async () => {
    const refs = await mediaLib.findMediaReferences(UNDER_PATH);
    const settingLabels = refs.filter((r) => r.kind === "setting").map((r) => r.label);
    expect(settingLabels).toContain(`Setting: ${TAG}_setting`);
  });

  it("counts a post-content reference to a percent path", async () => {
    const refs = await mediaLib.findMediaReferences(PCT_PATH);
    const postLabels = refs.filter((r) => r.kind === "post").map((r) => r.label);
    expect(postLabels).toContain(`Post: ${TAG} pct post`);
  });

  it("does not treat _ as a wildcard", async () => {
    const refs = await mediaLib.findMediaReferences(UNDER_PATH);
    const postLabels = refs.filter((r) => r.kind === "post").map((r) => r.label);
    expect(postLabels).not.toContain(`Post: ${TAG} under decoy`);
  });

  it("does not treat % as a wildcard", async () => {
    const refs = await mediaLib.findMediaReferences(PCT_PATH);
    const postLabels = refs.filter((r) => r.kind === "post").map((r) => r.label);
    expect(postLabels).not.toContain(`Post: ${TAG} pct decoy`);
  });

  it("still counts references to a plain path (unchanged behaviour)", async () => {
    const refs = await mediaLib.findMediaReferences(PLAIN_PATH);
    const postLabels = refs.filter((r) => r.kind === "post").map((r) => r.label);
    expect(postLabels).toContain(`Post: ${TAG} plain post`);
  });
});

describe("listItineraryPhotos search LIKE escape", () => {
  it("finds a photo by a caption containing _", async () => {
    const result = await mediaLib.listItineraryPhotos({ q: "beach_house" });
    expect(result.items.map((i) => i.id)).toContain(underMediaId);
  });

  it("finds a photo by a file name containing _", async () => {
    const result = await mediaLib.listItineraryPhotos({ q: "under_score" });
    expect(result.items.map((i) => i.id)).toContain(underMediaId);
  });

  it("finds a literal %_ caption and not the wildcard decoy", async () => {
    const result = await mediaLib.listItineraryPhotos({ q: "100%_done" });
    const ids = result.items.map((i) => i.id);
    expect(ids).toContain(pctMediaId);
    const decoy = result.items.find((i) => i.path.includes("decoy"));
    expect(decoy).toBeUndefined();
  });

  it("still finds a photo by a plain caption (unchanged behaviour)", async () => {
    const result = await mediaLib.listItineraryPhotos({ q: "beachhouse" });
    expect(result.items.map((i) => i.id)).toContain(plainMediaId);
  });

  it("property needle containing _ finds the stays photo", async () => {
    const result = await mediaLib.listItineraryPhotos({ property: "Beach_house Inn r52t" });
    expect(result.propertyItems.map((i) => i.id)).toContain(staysMediaId);
  });
});

describe("GET /api/media q search LIKE escape", () => {
  it("finds a photo by a file name containing _", async () => {
    const res = await mediaGET(
      new NextRequest(`http://localhost/api/media?scope=all&q=${encodeURIComponent(`${TAG}-under_score`)}`)
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.items.map((i: { id: number }) => i.id)).toContain(underMediaId);
  });
});
