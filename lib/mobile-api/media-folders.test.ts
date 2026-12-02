// @vitest-environment node
// Mobile photo folders tests (parity fix slice F, audit row 45).
// Folders are the one shared organization system: phone filing via
// PATCH folderId, folder CRUD via lib/mobile-api/folders, folder
// filter + counts in listItineraryPhotos. Runs against the clone's
// real site.db like the other mobile-api suites; fixture cleanup
// deletes children first (no FK cascades).

import { describe, it, expect, afterAll, vi } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import { eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { activityLog, folders, media } from "@/drizzle/schema";
import { MobileApiError } from "./index";
import {
  getMediaDetailTx,
  getMediaWithUsage,
  parsePatchMedia,
  patchMediaComposite,
  type MobileMediaDetail,
} from "./media";
import {
  createFolderForMobile,
  deleteFolderForMobile,
  listFoldersForMobile,
  parseCreateFolder,
  parseUpdateFolder,
  updateFolderForMobile,
} from "./folders";
import { listItineraryPhotos } from "@/lib/media";
import { cleanFolderName, getFolderTree } from "@/lib/folders";

let mockUserId = 2;
vi.mock("@/lib/auth", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    requireAuth: async () => ({ id: mockUserId, username: "dev" }),
  };
});
process.env.SITE_URL = "https://mycaltravels.example.test";

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "mobile-folders-"));
process.env.UPLOADS_DIR = tmpRoot;

const mediaIds: number[] = [];
const folderIds: number[] = [];
const uniq = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

function tx<T>(fn: (tx: any) => T): T {
  return db.transaction(fn, { behavior: "immediate" });
}

async function seedPhoto(opts?: {
  folder?: string;
  folderId?: number | null;
  category?: string | null;
  deletedAt?: string | null;
}): Promise<number> {
  const name = `mobilefolder${uniq().replace(/[^a-z0-9]/gi, "")}`.slice(0, 28);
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
      folderId: opts?.folderId ?? null,
      category: opts?.category === undefined ? "other" : opts.category,
      deletedAt: opts?.deletedAt ?? null,
    })
    .returning();
  mediaIds.push(row.id);
  return row.id;
}

async function seedFolder(name: string, parentId?: number | null): Promise<number> {
  const [row] = await db
    .insert(folders)
    .values({ name: `${name}-${uniq()}`, parentId: parentId ?? null })
    .returning();
  folderIds.push(row.id);
  return row.id;
}

function patch(id: number, body: unknown, userId = 2): MobileMediaDetail {
  const input = parsePatchMedia(body);
  const res = tx((t) => patchMediaComposite(t, id, input, userId));
  return (res.payload as { media: MobileMediaDetail }).media;
}

afterAll(async () => {
  if (mediaIds.length) {
    await db.delete(activityLog).where(inArray(activityLog.entityId, mediaIds));
    await db.delete(media).where(inArray(media.id, mediaIds));
  }
  if (folderIds.length) {
    // Children first (parent FK has no cascade in app deletes).
    const rows = await db
      .select()
      .from(folders)
      .where(inArray(folders.id, folderIds));
    const childIds = rows.filter((r) => r.parentId !== null).map((r) => r.id);
    const rootIds = rows.filter((r) => r.parentId === null).map((r) => r.id);
    if (childIds.length) {
      await db.delete(folders).where(inArray(folders.id, childIds));
    }
    if (rootIds.length) {
      await db.delete(folders).where(inArray(folders.id, rootIds));
    }
  }
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

describe("cleanFolderName", () => {
  it("trims, collapses, caps, and empties to null", () => {
    expect(cleanFolderName("  Japan   2026 ")).toBe("Japan 2026");
    expect(cleanFolderName("")).toBeNull();
    expect(cleanFolderName("   ")).toBeNull();
    expect(cleanFolderName(42)).toBeNull();
    expect(cleanFolderName("a".repeat(150))).toHaveLength(100);
  });
});

describe("PATCH folderId (move / unfile)", () => {
  it("files a photo into a folder and reports the path label", async () => {
    const parent = await seedFolder("Japan");
    const child = await seedFolder("Tokyo", parent);
    const id = await seedPhoto();
    const detail = patch(id, { folderId: child });
    expect(detail.folderId).toBe(child);
    expect(detail.folderName).toContain(" › ");
    expect(detail.folderName).toContain("Tokyo-");
    const [row] = await db.select().from(media).where(eq(media.id, id));
    expect(row.folderId).toBe(child);
  });

  it("unfiles with folderId null", async () => {
    const folder = await seedFolder("Trips");
    const id = await seedPhoto({ folderId: folder });
    const detail = patch(id, { folderId: null });
    expect(detail.folderId).toBeNull();
    expect(detail.folderName).toBeNull();
  });

  it("rejects an unknown or deleted folder with a 400 field error", async () => {
    const id = await seedPhoto();
    expect(() => patch(id, { folderId: 999999999 })).toThrowError(
      MobileApiError
    );
    const folder = await seedFolder("Gone");
    await db
      .update(folders)
      .set({ deletedAt: new Date().toISOString() })
      .where(eq(folders.id, folder));
    try {
      patch(id, { folderId: folder });
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(MobileApiError);
      expect((err as MobileApiError).status).toBe(400);
    }
    const [row] = await db.select().from(media).where(eq(media.id, id));
    expect(row.folderId).toBeNull();
  });

  it("keeps the scope guard: non-library rows 404", async () => {
    const folder = await seedFolder("Scope");
    const brandId = await seedPhoto({ folder: "brand" });
    try {
      patch(brandId, { folderId: folder });
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(MobileApiError);
      expect((err as MobileApiError).status).toBe(404);
    }
  });

  it("detail reads carry folder info (tx + usage paths)", async () => {
    const folder = await seedFolder("Detail");
    const id = await seedPhoto({ folderId: folder });
    const viaTx = tx((t) => getMediaDetailTx(t, id));
    expect(viaTx.folderId).toBe(folder);
    expect(viaTx.folderName).toContain("Detail-");
    const { media: viaUsage } = await getMediaWithUsage(id);
    expect(viaUsage.folderId).toBe(folder);
    expect(viaUsage.folderName).toContain("Detail-");
  });

  it("rejects a non-integer folderId at parse time", () => {
    expect(() => parsePatchMedia({ folderId: 1.5 })).toThrowError(
      MobileApiError
    );
    expect(() => parsePatchMedia({ folderId: "3" })).toThrowError(
      MobileApiError
    );
    expect(parsePatchMedia({ folderId: null }).folderId).toBeNull();
  });
});

describe("listItineraryPhotos folder filter + payload", () => {
  it("filters by folder and by unfiled; items carry folder info", async () => {
    const folder = await seedFolder("Filter");
    const filed = await seedPhoto({ folderId: folder });
    const unfiled = await seedPhoto();

    const inFolder = await listItineraryPhotos({ folderId: folder, limit: 48 });
    const filedItem = inFolder.items.find((i) => i.id === filed);
    expect(filedItem).toBeTruthy();
    expect(filedItem?.folderId).toBe(folder);
    expect(filedItem?.folderName).toContain("Filter-");
    expect(inFolder.items.some((i) => i.id === unfiled)).toBe(false);

    const unfiledList = await listItineraryPhotos({
      folderId: "unfiled",
      limit: 48,
    });
    expect(unfiledList.items.some((i) => i.id === unfiled)).toBe(true);
    expect(unfiledList.items.some((i) => i.id === filed)).toBe(false);
    expect(unfiledList.items.every((i) => i.folderId === null)).toBe(true);
  });

  it("returns the folder list with library-scoped counts + unfiledCount", async () => {
    const folder = await seedFolder("Counts");
    await seedPhoto({ folderId: folder });
    await seedPhoto({ folderId: folder });
    // A non-library file in the same folder must NOT count on phone.
    await seedPhoto({ folder: "general", folderId: folder });
    // A hidden library photo must NOT count either.
    await seedPhoto({ folderId: folder, deletedAt: new Date().toISOString() });

    const list = await listItineraryPhotos({ limit: 1 });
    const entry = list.folders.find((f) => f.id === folder);
    expect(entry?.count).toBe(2);
    expect(entry?.pathLabel).toContain("Counts-");
    expect(list.unfiledCount).toBeGreaterThanOrEqual(0);
  });
});

describe("mobile folder CRUD", () => {
  it("creates, renames, moves, and lists folders", async () => {
    const created = await createFolderForMobile(
      parseCreateFolder({ name: `Created-${uniq()}` })
    );
    expect(created.status).toBe(201);
    const folder = (created.payload as { folder: { id: number; name: string } })
      .folder;
    folderIds.push(folder.id);

    const parent = await seedFolder("Parent");
    const moved = await updateFolderForMobile(
      folder.id,
      parseUpdateFolder({ parentId: parent })
    );
    const movedFolder = (
      moved.payload as { folder: { parentId: number; pathLabel: string } }
    ).folder;
    expect(movedFolder.parentId).toBe(parent);
    expect(movedFolder.pathLabel).toContain(" › ");

    const renamed = await updateFolderForMobile(
      folder.id,
      parseUpdateFolder({ name: `Renamed-${uniq()}` })
    );
    expect(
      (renamed.payload as { folder: { name: string } }).folder.name
    ).toContain("Renamed-");

    const list = await listFoldersForMobile();
    expect(list.folders.some((f) => f.id === folder.id)).toBe(true);
  });

  it("rejects empty names and unknown parents", async () => {
    expect(() => parseCreateFolder({ name: "   " })).toThrowError(
      MobileApiError
    );
    await expect(
      createFolderForMobile(parseCreateFolder({ name: "X", parentId: 999999999 }))
    ).rejects.toMatchObject({ status: 400 });
  });

  it("refuses to move a folder into itself or a descendant", async () => {
    const parent = await seedFolder("CycleP");
    const child = await seedFolder("CycleC", parent);
    await expect(
      updateFolderForMobile(parent, parseUpdateFolder({ parentId: child }))
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      updateFolderForMobile(parent, parseUpdateFolder({ parentId: parent }))
    ).rejects.toMatchObject({ status: 400 });
  });

  it("delete unfiles photos (incl. subfolders) and never deletes them", async () => {
    const parent = await seedFolder("DelP");
    const child = await seedFolder("DelC", parent);
    const inParent = await seedPhoto({ folderId: parent });
    const inChild = await seedPhoto({ folderId: child });
    const generalInChild = await seedPhoto({
      folder: "general",
      folderId: child,
    });

    const result = await deleteFolderForMobile(parent);
    expect(result.status).toBe(200);

    for (const id of [inParent, inChild, generalInChild]) {
      const [row] = await db.select().from(media).where(eq(media.id, id));
      expect(row).toBeTruthy();
      expect(row.folderId).toBeNull();
      expect(row.deletedAt).toBeNull();
    }
    const tree = await getFolderTree();
    const flatIds = JSON.stringify(tree);
    expect(flatIds).not.toContain(`"id":${parent}`);
    expect(flatIds).not.toContain(`"id":${child}`);

    await expect(deleteFolderForMobile(parent)).rejects.toMatchObject({
      status: 404,
    });
  });
});
