import fs from "fs";
import os from "os";
import path from "path";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

// Point uploads at a temp dir before any module reads UPLOADS_DIR.
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "photo-library-"));
process.env.UPLOADS_DIR = tmpRoot;

// Portal-session cookie the uploads route will see (filled in beforeAll).
let portalCookie = { name: "portal_session", value: "" };
vi.mock("next/headers", () => ({
  cookies: async () => ({ getAll: () => [portalCookie] }),
}));
vi.mock("@/lib/auth", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, getCurrentUser: async () => null };
});

let db: typeof import("@/lib/db").db;
let schema: typeof import("@/drizzle/schema");
let createPortal: typeof import("@/lib/portal").createPortal;
let addPortalMember: typeof import("@/lib/portal").addPortalMember;
let hashToken: typeof import("@/lib/portal").hashToken;
let portalSessionCookieName: typeof import("@/lib/portal").portalSessionCookieName;
let itinerariesLib: typeof import("@/lib/itineraries");
let processItineraryPhoto: typeof import("@/lib/itinerary-photos").processItineraryPhoto;
let resolvePhoto: typeof import("@/lib/itinerary-photos").resolvePhoto;
let mediaLib: typeof import("@/lib/media");
let uploadsGET: typeof import("@/app/api/uploads/[...path]/route").GET;
let eq: typeof import("drizzle-orm").eq;

const cleanup = {
  segmentIds: [] as number[],
  stayIds: [] as number[],
  dayIds: [] as number[],
  sectionIds: [] as number[],
  itineraryIds: [] as number[],
  sessionIds: [] as string[],
  memberIds: [] as number[],
  portalIds: [] as number[],
  mediaIds: [] as number[],
};

async function makeJpeg(width = 1200, height = 800): Promise<Buffer> {
  return sharp({
    create: { width, height, channels: 3, background: { r: 90, g: 140, b: 70 } },
  })
    .jpeg()
    .toBuffer();
}

async function makeTrip() {
  const [portal] = await createPortal({
    name: `Library test ${Date.now()}-${Math.random()}`,
  });
  cleanup.portalIds.push(portal.id);
  const [itinerary] = await itinerariesLib.createItinerary(portal.id, "Library test trip");
  cleanup.itineraryIds.push(itinerary.id);
  const [section] = await itinerariesLib.createSection(itinerary.id, {
    title: "Main",
    startDate: "2027-03-04",
    endDate: "2027-03-10",
  });
  cleanup.sectionIds.push(section.id);
  const [day] = await itinerariesLib.createDay(section.id, {
    date: "2027-03-05",
    dayNumber: 1,
  });
  cleanup.dayIds.push(day.id);
  return { portal, itinerary, section, day };
}

beforeAll(async () => {
  ({ db } = await import("@/lib/db"));
  schema = await import("@/drizzle/schema");
  ({ createPortal, addPortalMember, hashToken, portalSessionCookieName } =
    await import("@/lib/portal"));
  itinerariesLib = await import("@/lib/itineraries");
  ({ processItineraryPhoto, resolvePhoto } = await import("@/lib/itinerary-photos"));
  mediaLib = await import("@/lib/media");
  ({ GET: uploadsGET } = await import("@/app/api/uploads/[...path]/route"));
  ({ eq } = await import("drizzle-orm"));
});

afterAll(async () => {
  for (const id of cleanup.segmentIds) {
    await db.delete(schema.itinerarySegments).where(eq(schema.itinerarySegments.id, id));
  }
  for (const id of cleanup.stayIds) {
    await db.delete(schema.itineraryStays).where(eq(schema.itineraryStays.id, id));
  }
  for (const id of cleanup.dayIds) {
    await db.delete(schema.itineraryDays).where(eq(schema.itineraryDays.id, id));
  }
  for (const id of cleanup.sectionIds) {
    await db.delete(schema.itinerarySections).where(eq(schema.itinerarySections.id, id));
  }
  for (const id of cleanup.itineraryIds) {
    await db.delete(schema.itineraries).where(eq(schema.itineraries.id, id));
  }
  for (const id of cleanup.sessionIds) {
    await db.delete(schema.portalSessions).where(eq(schema.portalSessions.id, id));
  }
  for (const id of cleanup.memberIds) {
    await db.delete(schema.portalMembers).where(eq(schema.portalMembers.id, id));
  }
  for (const id of cleanup.portalIds) {
    await db.delete(schema.portals).where(eq(schema.portals.id, id));
  }
  for (const id of cleanup.mediaIds) {
    await db.delete(schema.media).where(eq(schema.media.id, id));
  }
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

describe("library filing at upload", () => {
  it("stay uploads land in Stays with the property name as label", async () => {
    const out = await processItineraryPhoto(await makeJpeg(), "hotel.jpg", {
      kind: "stay",
      label: "Hotel Niwa Tokyo",
    });
    const row = await mediaLib.findMediaByPath(out.path);
    expect(row).not.toBeNull();
    cleanup.mediaIds.push(row!.id);
    expect(row!.category).toBe("stays");
    expect(row!.caption).toBe("Hotel Niwa Tokyo");
  });

  it("flight uploads land in Transport with no label", async () => {
    const out = await processItineraryPhoto(await makeJpeg(), "plane.jpg", {
      kind: "segment:flight",
      label: "Flight for the Smith family",
    });
    const row = await mediaLib.findMediaByPath(out.path);
    cleanup.mediaIds.push(row!.id);
    expect(row!.category).toBe("transport");
    expect(row!.caption).toBeNull();
  });

  it("caption backfills on stay save when the name was empty at upload", async () => {
    const { section } = await makeTrip();
    const out = await processItineraryPhoto(await makeJpeg(), "ryokan.jpg", {
      kind: "stay",
      label: "",
    });
    const before = await mediaLib.findMediaByPath(out.path);
    cleanup.mediaIds.push(before!.id);
    expect(before!.caption).toBeNull();

    const [stay] = await itinerariesLib.createStay(section.id, {
      hotelName: "Yumoto Fujiya Hotel",
      checkInDate: "2027-03-06",
      checkOutDate: "2027-03-08",
      imagePath: out.path,
    });
    cleanup.stayIds.push(stay.id);
    const after = await mediaLib.findMediaByPath(out.path);
    expect(after!.caption).toBe("Yumoto Fujiya Hotel");
  });

  it("segment saves backfill meal/activity titles but never travel titles", async () => {
    const { day } = await makeTrip();

    const mealPhoto = await processItineraryPhoto(await makeJpeg(), "food.jpg", {
      kind: "segment:meal",
    });
    const mealRow = await mediaLib.findMediaByPath(mealPhoto.path);
    cleanup.mediaIds.push(mealRow!.id);
    const [meal] = await itinerariesLib.createSegment(day.id, {
      type: "meal",
      title: "Tempura lunch",
      imagePath: mealPhoto.path,
    });
    cleanup.segmentIds.push(meal.id);
    expect((await mediaLib.findMediaByPath(mealPhoto.path))!.caption).toBe("Tempura lunch");

    const flightPhoto = await processItineraryPhoto(await makeJpeg(), "flight.jpg", {
      kind: "segment:flight",
    });
    const flightRow = await mediaLib.findMediaByPath(flightPhoto.path);
    cleanup.mediaIds.push(flightRow!.id);
    const [flight] = await itinerariesLib.createSegment(day.id, {
      type: "travel",
      title: "Flight for the Smith family",
      imagePath: flightPhoto.path,
    });
    cleanup.segmentIds.push(flight.id);
    expect((await mediaLib.findMediaByPath(flightPhoto.path))!.caption).toBeNull();
  });
});

describe("photo path guard", () => {
  it("rejects attaching a path with no library media row", async () => {
    const { day } = await makeTrip();
    await expect(
      itinerariesLib.createSegment(day.id, {
        type: "activity",
        title: "Ghost photo",
        imagePath: "itinerary-photos/abcdefghijklmnop.webp",
      })
    ).rejects.toThrow("Invalid photo path");
  });

  it("re-saving an item whose photo was hidden still works", async () => {
    const { day } = await makeTrip();
    const out = await processItineraryPhoto(await makeJpeg(), "temple.jpg", {
      kind: "segment:activity",
      label: "Sensō-ji Temple",
    });
    const row = await mediaLib.findMediaByPath(out.path);
    cleanup.mediaIds.push(row!.id);
    const [segment] = await itinerariesLib.createSegment(day.id, {
      type: "activity",
      title: "Sensō-ji Temple",
      imagePath: out.path,
    });
    cleanup.segmentIds.push(segment.id);

    await mediaLib.hideItineraryPhoto(row!.id);
    const updated = await itinerariesLib.updateSegment(segment.id, {
      title: "Sensō-ji Temple at dawn",
      imagePath: out.path,
    });
    expect(updated[0].title).toBe("Sensō-ji Temple at dawn");
  });
});

describe("hide from library (mandatory: live portals keep working)", () => {
  it("upload → attach → hide → client fetch still 200, card still resolves", async () => {
    const { portal, day } = await makeTrip();

    // Portal member + session for the uploads route.
    const memberRows = await addPortalMember(
      portal.id,
      `library-test-${Date.now()}@example.com`,
      "Library Tester"
    );
    const member = memberRows[0];
    cleanup.memberIds.push(member.id);
    const rawToken = `test-token-${Date.now()}-${Math.random()}`;
    const sessionId = hashToken(rawToken);
    await db.insert(schema.portalSessions).values({
      id: sessionId,
      portalId: portal.id,
      memberId: member.id,
      expiresAt: new Date(Date.now() + 3600_000).toISOString(),
    });
    cleanup.sessionIds.push(sessionId);
    portalCookie = { name: portalSessionCookieName(portal.id), value: rawToken };

    // Upload + attach.
    const out = await processItineraryPhoto(await makeJpeg(), "temple.jpg", {
      kind: "segment:activity",
      label: "Sensō-ji Temple",
    });
    const row = await mediaLib.findMediaByPath(out.path);
    cleanup.mediaIds.push(row!.id);
    const [segment] = await itinerariesLib.createSegment(day.id, {
      type: "activity",
      title: "Sensō-ji Temple",
      imagePath: out.path,
    });
    cleanup.segmentIds.push(segment.id);

    const fetchUpload = (rel: string) =>
      uploadsGET(new NextRequest(`http://localhost/api/uploads/${rel}`), {
        params: { path: rel.split("/") },
      });

    // Before hide: full + thumb variants serve for the portal client.
    expect((await fetchUpload(out.path)).status).toBe(200);
    const thumbRel = out.path.replace(".webp", "-320.webp");
    expect((await fetchUpload(thumbRel)).status).toBe(200);

    // Hide from the library.
    await mediaLib.hideItineraryPhoto(row!.id);

    // After hide: the live portal must be completely unaffected.
    expect((await fetchUpload(out.path)).status).toBe(200);
    expect((await fetchUpload(thumbRel)).status).toBe(200);
    expect(resolvePhoto(out.path)).not.toBeNull();

    // …but the picker no longer lists it.
    const list = await mediaLib.listItineraryPhotos({ limit: 48 });
    expect(list.items.some((i) => i.id === row!.id)).toBe(false);
  });
});

describe("replaced photos stay in the library (consensus E2-a)", () => {
  it("replace then remove: the old photo stays pickable, file on disk", async () => {
    const { day } = await makeTrip();

    const first = await processItineraryPhoto(await makeJpeg(), "first.jpg", {
      kind: "segment:activity",
      label: "First photo",
    });
    const firstRow = await mediaLib.findMediaByPath(first.path);
    cleanup.mediaIds.push(firstRow!.id);
    const [segment] = await itinerariesLib.createSegment(day.id, {
      type: "activity",
      title: "First photo",
      imagePath: first.path,
    });
    cleanup.segmentIds.push(segment.id);

    // Replace the segment's photo with a different one.
    const second = await processItineraryPhoto(await makeJpeg(), "second.jpg", {
      kind: "segment:activity",
      label: "Second photo",
    });
    const secondRow = await mediaLib.findMediaByPath(second.path);
    cleanup.mediaIds.push(secondRow!.id);
    await itinerariesLib.updateSegment(segment.id, { imagePath: second.path });

    // The replaced photo is untouched: not hidden, still listed by
    // the picker, file still on disk — a reusable library asset.
    const afterReplace = await mediaLib.findMediaByPath(first.path);
    expect(afterReplace!.deletedAt).toBeNull();
    let list = await mediaLib.listItineraryPhotos({ limit: 48 });
    expect(list.items.some((i) => i.id === firstRow!.id)).toBe(true);
    expect(fs.existsSync(path.join(tmpRoot, first.path))).toBe(true);

    // Removing the photo from the segment changes nothing either.
    await itinerariesLib.updateSegment(segment.id, { imagePath: null });
    const afterRemove = await mediaLib.findMediaByPath(second.path);
    expect(afterRemove!.deletedAt).toBeNull();
    list = await mediaLib.listItineraryPhotos({ limit: 48 });
    expect(list.items.some((i) => i.id === secondRow!.id)).toBe(true);
    expect(fs.existsSync(path.join(tmpRoot, second.path))).toBe(true);
  });
});

describe("listItineraryPhotos", () => {
  const seededIds: number[] = [];

  async function seedPhoto(opts: {
    name: string;
    category: string | null;
    caption: string | null;
    withThumb: boolean;
  }) {
    const filePath = `itinerary-photos/${opts.name}.webp`;
    const dir = path.join(tmpRoot, "itinerary-photos");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(tmpRoot, filePath), Buffer.from("fake-webp"));
    fs.writeFileSync(
      path.join(tmpRoot, filePath.replace(".webp", "-1100.webp")),
      Buffer.from("fake-webp-1100")
    );
    if (opts.withThumb) {
      fs.writeFileSync(
        path.join(tmpRoot, filePath.replace(".webp", "-320.webp")),
        Buffer.from("fake-webp-320")
      );
    }
    const [row] = await db
      .insert(schema.media)
      .values({
        filePath,
        fileName: `${opts.name}.jpg`,
        fileType: "image/webp",
        fileSize: 100,
        folder: "itinerary-photos",
        caption: opts.caption,
        category: opts.category,
      })
      .returning();
    seededIds.push(row.id);
    cleanup.mediaIds.push(row.id);
    return row;
  }

  beforeAll(async () => {
    // db/schema are assigned in the outer beforeAll, which runs first
    // (declared earlier in the file).
    await seedPhoto({
      name: "testlibniwa00000001",
      category: "stays",
      caption: "Hotel Niwa Tokyo",
      withThumb: true,
    });
    await seedPhoto({
      name: "testlibokura0000002",
      category: "stays",
      caption: "Hotel Okura",
      withThumb: false,
    });
    await seedPhoto({
      name: "testlibfood00000003",
      category: "food-drink",
      caption: "Tempura lunch",
      withThumb: true,
    });
    await seedPhoto({
      name: "testlibnull00000004",
      category: null,
      caption: null,
      withThumb: true,
    });
  });

  it("lists newest first with thumb fallback", async () => {
    const list = await mediaLib.listItineraryPhotos({ limit: 48 });
    const mine = list.items.filter((i) => seededIds.includes(i.id));
    expect(mine.map((i) => i.id)).toEqual([...seededIds].reverse());
    const okura = mine.find((i) => i.label === "Hotel Okura")!;
    expect(okura.thumbPath.endsWith("-1100.webp")).toBe(true); // no 320 file
    const niwa = mine.find((i) => i.label === "Hotel Niwa Tokyo")!;
    expect(niwa.thumbPath.endsWith("-320.webp")).toBe(true);
  });

  it("filters by category; NULL reads as other", async () => {
    const stays = await mediaLib.listItineraryPhotos({ category: "stays", limit: 48 });
    const stayIds = stays.items.map((i) => i.id);
    expect(stayIds).toContain(seededIds[0]);
    expect(stayIds).toContain(seededIds[1]);
    expect(stayIds).not.toContain(seededIds[2]);

    const other = await mediaLib.listItineraryPhotos({ category: "other", limit: 48 });
    expect(other.items.map((i) => i.id)).toContain(seededIds[3]);
    expect(other.items.find((i) => i.id === seededIds[3])!.category).toBe("other");
  });

  it("searches captions", async () => {
    const list = await mediaLib.listItineraryPhotos({ q: "niwa", limit: 48 });
    const ids = list.items.map((i) => i.id);
    expect(ids).toContain(seededIds[0]);
    expect(ids).not.toContain(seededIds[1]);
    expect(ids).not.toContain(seededIds[2]);
    expect(ids).not.toContain(seededIds[3]);
  });

  it("paginates by keyset cursor", async () => {
    const page1 = await mediaLib.listItineraryPhotos({ limit: 2 });
    expect(page1.items).toHaveLength(2);
    expect(page1.nextCursor).toBe(page1.items[1].id);
    const page2 = await mediaLib.listItineraryPhotos({
      limit: 2,
      cursor: page1.nextCursor,
    });
    const overlap = page2.items.filter((i) =>
      page1.items.some((p) => p.id === i.id)
    );
    expect(overlap).toHaveLength(0);
  });

  it("reports non-empty category chips with counts", async () => {
    const list = await mediaLib.listItineraryPhotos({ limit: 1 });
    const staysChip = list.categories.find((c) => c.slug === "stays");
    expect(staysChip).toBeDefined();
    expect(staysChip!.count).toBeGreaterThanOrEqual(2);
    expect(list.total).toBeGreaterThanOrEqual(seededIds.length);
  });

  it("matches previously used photos by property name", async () => {
    const list = await mediaLib.listItineraryPhotos({
      property: "  hotel   niwa tokyo ",
      limit: 1,
    });
    const ids = list.propertyItems.map((i) => i.id);
    expect(ids).toContain(seededIds[0]);
    expect(ids).not.toContain(seededIds[1]);
    for (const item of list.propertyItems) {
      expect(item.label?.trim().toLowerCase().replace(/\s+/g, " ")).toBe(
        "hotel niwa tokyo"
      );
    }
  });
});
