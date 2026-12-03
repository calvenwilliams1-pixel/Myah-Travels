// @vitest-environment node
// Mobile content-library tests (2026-11-30).
// Runs against the clone's real site.db like the other mobile-api
// suites; fixture cleanup deletes children first (no FK cascades).
// Node environment — file creates run through saveFile/sharp.

import { describe, it, expect, afterAll } from "vitest";
import { existsSync, readFileSync, unlinkSync } from "fs";
import path from "path";
import { eq, inArray } from "drizzle-orm";
import { File as NodeFile } from "node:buffer";
import { db } from "@/lib/db";
import {
  contentLibrary,
  idempotencyKeys,
  portalItems,
  portals,
} from "@/drizzle/schema";
import { createPortal } from "@/lib/portal";
import { getPortalItemsWithContent } from "@/lib/portal-items";
import { MobileApiError, withIdempotency } from "./index";
import {
  createLibraryFileItem,
  createLibraryTextItemComposite,
  deleteLibraryItemComposite,
  getLibraryItemForMobile,
  hashLibraryUpload,
  listLibraryForMobile,
  parseCreateLibraryText,
  parsePatchLibraryItem,
  patchLibraryItemComposite,
  replaceLibraryFileItem,
  restoreLibraryItemComposite,
  type MobileLibraryItemDetail,
} from "./library";
import { htmlToPlainText, plainTextToHtml } from "@/lib/content-library/text";

const portalIds: number[] = [];
const itemIds: number[] = [];
const idemKeys: string[] = [];
const uniq = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

const MINIMAL_PDF = Buffer.from(
  "%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF"
);
// Structurally valid minimal CFB (header + FAT + directory) holding a
// WordDocument stream — a bare OLE header + zeros stopped counting as
// a Word file in fix #55 (pass4-uploads R5).
function makeWordCfb(): Buffer {
  const FREESECT = 0xffffffff;
  const ENDOFCHAIN = 0xfffffffe;
  const header = Buffer.alloc(512);
  Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).copy(header, 0);
  header.writeUInt16LE(0x003e, 24);
  header.writeUInt16LE(0x0003, 26);
  header.writeUInt16LE(0xfffe, 28);
  header.writeUInt16LE(9, 30);
  header.writeUInt16LE(6, 32);
  header.writeUInt32LE(1, 44);
  header.writeUInt32LE(1, 48);
  header.writeUInt32LE(4096, 56);
  header.writeUInt32LE(ENDOFCHAIN, 60);
  header.writeUInt32LE(ENDOFCHAIN, 68);
  header.writeUInt32LE(0, 76);
  for (let i = 1; i < 109; i++) header.writeUInt32LE(FREESECT, 76 + i * 4);
  const fat = Buffer.alloc(512);
  for (let i = 0; i < 128; i++) fat.writeUInt32LE(FREESECT, i * 4);
  fat.writeUInt32LE(0xfffffffd, 0);
  fat.writeUInt32LE(ENDOFCHAIN, 4);
  const dir = Buffer.alloc(512);
  const writeEntry = (index: number, name: string, objectType: number) => {
    const entry = index * 128;
    Buffer.from(name, "utf16le").copy(dir, entry);
    dir.writeUInt16LE((name.length + 1) * 2, entry + 64);
    dir[entry + 66] = objectType;
  };
  writeEntry(0, "Root Entry", 5);
  writeEntry(1, "WordDocument", 2);
  return Buffer.concat([header, fat, dir]);
}
const DOC_BYTES = makeWordCfb();
const PNG_BYTES = readFileSync(path.join(process.cwd(), "public/icons/icon-192.png"));

function tx<T>(fn: (tx: any) => T): T {
  return db.transaction(fn, { behavior: "immediate" });
}

function asFile(bytes: Buffer, name: string, type: string): File {
  return new NodeFile([new Uint8Array(bytes)], name, { type }) as unknown as File;
}

async function makePortal() {
  const [portal] = await createPortal({ name: `Library test ${uniq()}` });
  portalIds.push(portal.id);
  return portal;
}

function makeTextItem(title: string, text = "Pack sunscreen.\n\nBring a hat.") {
  const res = tx((t) =>
    createLibraryTextItemComposite(t, { title, textContent: text })
  );
  const item = (res.payload as { item: MobileLibraryItemDetail }).item;
  itemIds.push(item.id);
  return item;
}

async function attach(portalId: number, libraryId: number) {
  const [row] = await db
    .insert(portalItems)
    .values({ portalId, sourceType: "library", contentLibraryId: libraryId, position: 0 })
    .returning();
  return row;
}

function expectMobileError(fn: () => unknown, status: number, code?: string) {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(MobileApiError);
    const e = err as MobileApiError;
    expect(e.status).toBe(status);
    if (code) expect(e.code).toBe(code);
    return;
  }
  throw new Error("expected MobileApiError");
}

afterAll(async () => {
  for (const id of portalIds) {
    await db.delete(portalItems).where(eq(portalItems.portalId, id));
    await db.delete(portals).where(eq(portals.id, id));
  }
  if (itemIds.length) {
    await db.delete(portalItems).where(inArray(portalItems.contentLibraryId, itemIds));
    await db.delete(contentLibrary).where(inArray(contentLibrary.id, itemIds));
  }
  if (idemKeys.length) {
    await db.delete(idempotencyKeys).where(inArray(idempotencyKeys.key, idemKeys));
  }
});

describe("plain text conversion", () => {
  it("wraps paragraphs and breaks, escaping markup", () => {
    const html = plainTextToHtml("First <b>line</b>\nsecond line\n\nNew para");
    expect(html).toBe("<p>First &lt;b&gt;line&lt;/b&gt;<br>second line</p><p>New para</p>");
  });

  it("neutralizes script payloads", () => {
    const html = plainTextToHtml("<script>alert(1)</script>");
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
  });

  it("round-trips simple HTML back to plain text", () => {
    expect(htmlToPlainText("<p>One<br>two</p><p>Three</p>")).toBe("One\ntwo\n\nThree");
  });

  it("refuses rich HTML (headings, lists, bold)", () => {
    expect(htmlToPlainText("<h2>Title</h2><p>x</p>")).toBeNull();
    expect(htmlToPlainText("<ul><li>x</li></ul>")).toBeNull();
    expect(htmlToPlainText("<p><strong>x</strong></p>")).toBeNull();
  });
});

describe("create text item", () => {
  it("stores converted HTML with an explicit category", () => {
    const item = makeTextItem(`Packing ${uniq()}`);
    expect(item.type).toBe("text");
    expect(item.category).toBe("guide");
    expect(item.textEditable).toBe(true);
    expect(item.textPlain).toBe("Pack sunscreen.\n\nBring a hat.");
  });

  it("rejects an empty title and unknown fields", () => {
    expectMobileError(() => parseCreateLibraryText({ title: " ", textContent: "x" }), 422);
    expectMobileError(
      () => parseCreateLibraryText({ title: "t", textContent: "x", filePath: "/etc/passwd" }),
      400,
      "unknown_field"
    );
  });
});

describe("list + usage counts", () => {
  it("counts distinct trips, excludes soft-deleted portals, coalesces NULL category", async () => {
    const item = makeTextItem(`Usage ${uniq()}`);
    const p1 = await makePortal();
    const p2 = await makePortal();
    const pDead = await makePortal();
    await attach(p1.id, item.id);
    await attach(p2.id, item.id);
    await attach(pDead.id, item.id);
    await db
      .update(portals)
      .set({ deletedAt: new Date().toISOString() })
      .where(eq(portals.id, pDead.id));
    await db
      .update(contentLibrary)
      .set({ category: null })
      .where(eq(contentLibrary.id, item.id));

    const { items } = await listLibraryForMobile();
    const found = items.find((i) => i.id === item.id);
    expect(found).toBeDefined();
    expect(found!.usageCount).toBe(2);
    expect(found!.portalIds.sort()).toEqual([p1.id, p2.id].sort());
    expect(found!.category).toBe("other");
  });

  it("excludes soft-deleted items", async () => {
    const item = makeTextItem(`Gone ${uniq()}`);
    tx((t) => deleteLibraryItemComposite(t, item.id));
    const { items } = await listLibraryForMobile();
    expect(items.find((i) => i.id === item.id)).toBeUndefined();
    tx((t) => restoreLibraryItemComposite(t, item.id));
  });
});

describe("patch", () => {
  it("writes only the keys sent", () => {
    const item = makeTextItem(`Patch ${uniq()}`);
    const res = tx((t) => patchLibraryItemComposite(t, item.id, { category: "faq" }));
    const updated = (res.payload as { item: MobileLibraryItemDetail }).item;
    expect(updated.category).toBe("faq");
    expect(updated.title).toBe(item.title);
    expect(updated.textPlain).toBe("Pack sunscreen.\n\nBring a hat.");
  });

  it("edits plain-round-trippable text", () => {
    const item = makeTextItem(`Edit ${uniq()}`);
    const res = tx((t) =>
      patchLibraryItemComposite(t, item.id, { textContent: "New text." })
    );
    const updated = (res.payload as { item: MobileLibraryItemDetail }).item;
    expect(updated.textPlain).toBe("New text.");
  });

  it("refuses to flatten rich desktop formatting", async () => {
    const item = makeTextItem(`Rich ${uniq()}`);
    await db
      .update(contentLibrary)
      .set({ textContent: "<h2>Guide</h2><p>Body</p>" })
      .where(eq(contentLibrary.id, item.id));
    expectMobileError(
      () => tx((t) => patchLibraryItemComposite(t, item.id, { textContent: "flat" })),
      422
    );
    // Title/category edits still work on rich items.
    const res = tx((t) => patchLibraryItemComposite(t, item.id, { title: "Renamed" }));
    const updated = (res.payload as { item: MobileLibraryItemDetail }).item;
    expect(updated.title).toBe("Renamed");
    expect(updated.textEditable).toBe(false);
  });

  it("rejects unknown fields and empty patches", () => {
    expectMobileError(() => parsePatchLibraryItem({ deletedAt: null }), 400, "unknown_field");
    expectMobileError(() => parsePatchLibraryItem({}), 422);
  });
});

describe("delete / restore vs the wall", () => {
  it("hides the item from the wall, restore brings it back", async () => {
    const item = makeTextItem(`Wall ${uniq()}`);
    const portal = await makePortal();
    await attach(portal.id, item.id);

    let wall = await getPortalItemsWithContent(portal.id);
    expect(wall.find((i) => i.contentLibraryId === item.id)?.isMissing).toBeFalsy();

    tx((t) => deleteLibraryItemComposite(t, item.id));
    wall = await getPortalItemsWithContent(portal.id);
    const hidden = wall.find((i) => i.contentLibraryId === item.id);
    // The wall query must not throw or show a ghost: the item reads
    // as missing (filtered out by the renderer), never as content.
    expect(hidden === undefined || hidden.isMissing).toBe(true);

    tx((t) => restoreLibraryItemComposite(t, item.id));
    wall = await getPortalItemsWithContent(portal.id);
    expect(wall.find((i) => i.contentLibraryId === item.id)?.isMissing).toBeFalsy();
  });

  it("delete and restore are idempotent", () => {
    const item = makeTextItem(`Idem ${uniq()}`);
    expect(tx((t) => deleteLibraryItemComposite(t, item.id)).status).toBe(200);
    expect(tx((t) => deleteLibraryItemComposite(t, item.id)).status).toBe(200);
    expect(tx((t) => restoreLibraryItemComposite(t, item.id)).status).toBe(200);
    expect(tx((t) => restoreLibraryItemComposite(t, item.id)).status).toBe(200);
  });
});

describe("idempotent create replay", () => {
  it("replays the stored response instead of duplicating", () => {
    const key = crypto.randomUUID();
    idemKeys.push(key);
    const input = { title: `Replay ${uniq()}`, textContent: "Once only." };
    const run = () =>
      withIdempotency({
        key,
        endpoint: "POST /api/m/library",
        userId: 2,
        body: input,
        execute: (t) => createLibraryTextItemComposite(t, input),
      });
    const first = run();
    const second = run();
    const firstId = (first.payload as { item: MobileLibraryItemDetail }).item.id;
    const secondId = (second.payload as { item: MobileLibraryItemDetail }).item.id;
    itemIds.push(firstId);
    expect(second.replayed).toBe(true);
    expect(secondId).toBe(firstId);
  });
});

describe("file create + replace", () => {
  it("creates a PDF item from magic bytes", async () => {
    const file = asFile(MINIMAL_PDF, "airport-map.pdf", "application/pdf");
    const res = await createLibraryFileItem({
      file,
      bytes: MINIMAL_PDF,
      title: "Airport map",
    });
    const item = (res.payload as { item: MobileLibraryItemDetail }).item;
    itemIds.push(item.id);
    expect(res.status).toBe(201);
    expect(item.type).toBe("pdf");
    expect(item.filePath).toContain("library/");
  });

  it("creates an image item from a PNG", async () => {
    const file = asFile(PNG_BYTES, "resort.png", "image/png");
    const res = await createLibraryFileItem({
      file,
      bytes: PNG_BYTES,
      title: "Resort photo",
    });
    const item = (res.payload as { item: MobileLibraryItemDetail }).item;
    itemIds.push(item.id);
    expect(item.type).toBe("image");
  });

  it("accepts Word files as download cards (parity pass, 2026-12-01)", async () => {
    const file = asFile(DOC_BYTES, "guide.doc", "application/msword");
    const res = await createLibraryFileItem({
      file,
      bytes: DOC_BYTES,
      title: "Word guide",
    });
    const item = (res.payload as { item: MobileLibraryItemDetail }).item;
    itemIds.push(item.id);
    expect(res.status).toBe(201);
    expect(item.type).toBe("pdf");
  });

  it("replaces a PDF with a PDF but not with a photo", async () => {
    const file = asFile(MINIMAL_PDF, "v1.pdf", "application/pdf");
    const created = await createLibraryFileItem({ file, bytes: MINIMAL_PDF, title: "V1" });
    const item = (created.payload as { item: MobileLibraryItemDetail }).item;
    itemIds.push(item.id);

    const v2 = asFile(MINIMAL_PDF, "v2.pdf", "application/pdf");
    const replaced = await replaceLibraryFileItem({ id: item.id, file: v2, bytes: MINIMAL_PDF });
    const updated = (replaced.payload as { item: MobileLibraryItemDetail }).item;
    expect(updated.filePath).not.toBe(item.filePath);

    const png = asFile(PNG_BYTES, "photo.png", "image/png");
    await expect(
      replaceLibraryFileItem({ id: item.id, file: png, bytes: PNG_BYTES })
    ).rejects.toBeInstanceOf(MobileApiError);
  });

  it("replace removes the old file when nothing references it (fix #64)", async () => {
    const uploadsRoot = path.join(process.cwd(), "data", "uploads");
    const file = asFile(MINIMAL_PDF, "cleanup-v1.pdf", "application/pdf");
    const created = await createLibraryFileItem({ file, bytes: MINIMAL_PDF, title: "Cleanup V1" });
    const item = (created.payload as { item: MobileLibraryItemDetail }).item;
    itemIds.push(item.id);
    const oldAbs = path.join(uploadsRoot, item.filePath!);
    expect(existsSync(oldAbs)).toBe(true);

    const v2 = asFile(MINIMAL_PDF, "cleanup-v2.pdf", "application/pdf");
    const replaced = await replaceLibraryFileItem({ id: item.id, file: v2, bytes: MINIMAL_PDF });
    const updated = (replaced.payload as { item: MobileLibraryItemDetail }).item;
    expect(existsSync(oldAbs)).toBe(false);
    expect(existsSync(path.join(uploadsRoot, updated.filePath!))).toBe(true);
    unlinkSync(path.join(uploadsRoot, updated.filePath!));
  });

  it("replace keeps the old file when another row references it (fix #64)", async () => {
    const uploadsRoot = path.join(process.cwd(), "data", "uploads");
    const file = asFile(MINIMAL_PDF, "shared-v1.pdf", "application/pdf");
    const created = await createLibraryFileItem({ file, bytes: MINIMAL_PDF, title: "Shared V1" });
    const item = (created.payload as { item: MobileLibraryItemDetail }).item;
    itemIds.push(item.id);
    // A second library row pointing at the same file (desktop
    // paste-by-path legacy) — the file must survive the replace.
    const [twin] = await db
      .insert(contentLibrary)
      .values({ title: "Shared twin", type: "pdf", filePath: item.filePath })
      .returning();
    itemIds.push(twin.id);

    const v2 = asFile(MINIMAL_PDF, "shared-v2.pdf", "application/pdf");
    const replaced = await replaceLibraryFileItem({ id: item.id, file: v2, bytes: MINIMAL_PDF });
    const updated = (replaced.payload as { item: MobileLibraryItemDetail }).item;
    expect(existsSync(path.join(uploadsRoot, item.filePath!))).toBe(true);
    unlinkSync(path.join(uploadsRoot, item.filePath!));
    unlinkSync(path.join(uploadsRoot, updated.filePath!));
  });

  it("hash is deterministic and field-sensitive", () => {
    const a = hashLibraryUpload(MINIMAL_PDF, "Title", "guide");
    expect(hashLibraryUpload(MINIMAL_PDF, "Title", "guide")).toBe(a);
    expect(hashLibraryUpload(MINIMAL_PDF, "Other", "guide")).not.toBe(a);
    expect(hashLibraryUpload(MINIMAL_PDF, "Title", "faq")).not.toBe(a);
  });
});

describe("detail read", () => {
  it("404s for a deleted item", async () => {
    const item = makeTextItem(`Detail ${uniq()}`);
    tx((t) => deleteLibraryItemComposite(t, item.id));
    await expect(getLibraryItemForMobile(item.id)).rejects.toBeInstanceOf(MobileApiError);
    tx((t) => restoreLibraryItemComposite(t, item.id));
    const { item: back } = await getLibraryItemForMobile(item.id);
    expect(back.id).toBe(item.id);
  });
});
