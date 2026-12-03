// @vitest-environment node
// "Add to wall" upload tests (2026-11-30). Node environment like
// documents.test.ts — uploads run through saveFile/sharp.

import { describe, it, expect, afterAll } from "vitest";
import { readFileSync } from "fs";
import path from "path";
import { eq } from "drizzle-orm";
import { File as NodeFile } from "node:buffer";
import { db } from "@/lib/db";
import { portalItems, portals } from "@/drizzle/schema";
import { createPortal } from "@/lib/portal";
import { MobileApiError } from "./index";
import { hashWallUpload, titleFromFileName, uploadWallItemComposite } from "./wall-upload";

const portalIds: number[] = [];
const uniq = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

const MINIMAL_PDF = Buffer.from(
  "%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF"
);
// Legacy Word CFB signature — file-type sniffs this as "doc".
const DOC_BYTES = Buffer.concat([
  Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]),
  Buffer.alloc(512),
]);
const PNG_BYTES = readFileSync(path.join(process.cwd(), "public/icons/icon-192.png"));

async function makePortal() {
  const [portal] = await createPortal({ name: `Wall upload test ${uniq()}` });
  portalIds.push(portal.id);
  return portal;
}

function asFile(bytes: Buffer, name: string, type: string): File {
  return new NodeFile([new Uint8Array(bytes)], name, { type }) as unknown as File;
}

afterAll(async () => {
  for (const id of portalIds) {
    await db.delete(portalItems).where(eq(portalItems.portalId, id));
    await db.delete(portals).where(eq(portals.id, id));
  }
});

describe("titleFromFileName", () => {
  it("cleans separators and drops the extension", () => {
    expect(titleFromFileName("IMG_2041-beach_day.pdf")).toBe("IMG 2041 beach day");
    expect(titleFromFileName("meeting-notes.txt")).toBe("meeting notes");
    expect(titleFromFileName(".png")).toBe("Wall item");
  });
});

describe("hashWallUpload", () => {
  it("is deterministic and title-sensitive", () => {
    const a = hashWallUpload(MINIMAL_PDF, 7, "Title");
    expect(hashWallUpload(MINIMAL_PDF, 7, "Title")).toBe(a);
    expect(hashWallUpload(MINIMAL_PDF, 7, "Other")).not.toBe(a);
    expect(hashWallUpload(MINIMAL_PDF, 8, "Title")).not.toBe(a);
  });
});

describe("uploadWallItemComposite", () => {
  it("uploads a PDF as a card item with a cleaned title", async () => {
    const portal = await makePortal();
    const file = asFile(MINIMAL_PDF, "airport-map.pdf", "application/pdf");
    const res = await uploadWallItemComposite({ portalId: portal.id, file, bytes: MINIMAL_PDF });
    const item = (res.payload as { item: { id: number; title: string; type: string; displayMode: string } }).item;
    expect(res.status).toBe(201);
    expect(item.title).toBe("airport map");
    expect(item.type).toBe("pdf");
    expect(item.displayMode).toBe("card");
    const [row] = await db.select().from(portalItems).where(eq(portalItems.id, item.id));
    expect(row.sourceType).toBe("portal_specific");
    expect(row.category).toBeNull();
    expect(row.filePath).toContain("portal-wall/");
  });

  it("rejects full mode for PDFs (400)", async () => {
    const portal = await makePortal();
    const file = asFile(MINIMAL_PDF, "map.pdf", "application/pdf");
    await expect(
      uploadWallItemComposite({ portalId: portal.id, file, bytes: MINIMAL_PDF, displayMode: "full" })
    ).rejects.toMatchObject({ status: 400, code: "invalid_display_mode" });
  });

  it("uploads a photo as a full item by default", async () => {
    const portal = await makePortal();
    const file = asFile(PNG_BYTES, "beach.png", "image/png");
    const res = await uploadWallItemComposite({ portalId: portal.id, file, bytes: PNG_BYTES });
    const item = (res.payload as { item: { type: string; displayMode: string } }).item;
    expect(item.type).toBe("image");
    expect(item.displayMode).toBe("full");
  });

  it("stores a .txt as inline text, not a file", async () => {
    const portal = await makePortal();
    const bytes = Buffer.from("Meet at the lobby at 9.\nBring sunscreen.", "utf-8");
    const file = asFile(bytes, "meet-up.txt", "text/plain");
    const res = await uploadWallItemComposite({ portalId: portal.id, file, bytes });
    const item = (res.payload as { item: { id: number; type: string; displayMode: string } }).item;
    expect(item.type).toBe("text");
    expect(item.displayMode).toBe("full");
    const [row] = await db.select().from(portalItems).where(eq(portalItems.id, item.id));
    expect(row.filePath).toBeNull();
    expect(row.textContent).toContain("Meet at the lobby");
  });

  it("rejects an over-long text file", async () => {
    const portal = await makePortal();
    const bytes = Buffer.from("x".repeat(100_001), "utf-8");
    const file = asFile(bytes, "huge.txt", "text/plain");
    await expect(
      uploadWallItemComposite({ portalId: portal.id, file, bytes })
    ).rejects.toMatchObject({ status: 422, code: "upload_failed" });
  });

  it("rejects office files with the wall copy", async () => {
    const portal = await makePortal();
    const file = asFile(DOC_BYTES, "itinerary.doc", "application/msword");
    await expect(
      uploadWallItemComposite({ portalId: portal.id, file, bytes: DOC_BYTES })
    ).rejects.toMatchObject({ status: 422, code: "upload_failed" });
  });

  it("rejects unrecognized binaries", async () => {
    const portal = await makePortal();
    const bytes = Buffer.from([0x00, 0x01, 0x02, 0x03, 0x04, 0x05]);
    const file = asFile(bytes, "mystery.bin", "application/octet-stream");
    await expect(
      uploadWallItemComposite({ portalId: portal.id, file, bytes })
    ).rejects.toBeInstanceOf(MobileApiError);
  });

  it("blocks ID-looking filenames without acknowledgement, allows with it", async () => {
    const portal = await makePortal();
    const file = asFile(MINIMAL_PDF, "passport-scan.pdf", "application/pdf");
    await expect(
      uploadWallItemComposite({ portalId: portal.id, file, bytes: MINIMAL_PDF })
    ).rejects.toMatchObject({ status: 422, code: "policy_blocked" });
    const ok = await uploadWallItemComposite({
      portalId: portal.id,
      file,
      bytes: MINIMAL_PDF,
      acknowledgeNotId: true,
    });
    expect(ok.status).toBe(201);
  });
});

describe("uploadWallItemComposite friendly saveFile errors (Risky #54)", () => {
  it("surfaces the plain-words unreadable message for a corrupt photo", async () => {
    const portal = await makePortal();
    // Truncated real PNG: file-type sniffs "png", sharp then fails
    // to decode it. Pre-fix this surfaced as "That file type isn't
    // supported" (and raw libvips text on the desktop route).
    const corrupt = PNG_BYTES.subarray(0, 40);
    const file = asFile(corrupt, "beach.png", "image/png");
    await expect(
      uploadWallItemComposite({ portalId: portal.id, file, bytes: corrupt })
    ).rejects.toThrow("That photo could not be read. Please try a different one.");
  });
});
