// @vitest-environment node
import { describe, it, expect, afterAll } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { portalDocuments, portals } from "@/drizzle/schema";
import { createPortal, getPortalDocuments } from "@/lib/portal";
import { MobileApiError, undoTombstoneComposite, withIdempotency } from "./index";
import {
  deleteDocumentComposite,
  looksLikeIdDocument,
  uploadDocumentComposite,
} from "./documents";
import { randomUUID } from "crypto";
import { File as NodeFile } from "node:buffer";

const createdPortalIds: number[] = [];

// Minimal PDF: passes through saveFile without image processing.
const PNG_1PX = Buffer.from(
  "%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF"
);

afterAll(async () => {
  for (const id of createdPortalIds) {
    await db.delete(portalDocuments).where(eq(portalDocuments.portalId, id));
    await db.delete(portals).where(eq(portals.id, id));
  }
});

async function makePortal() {
  const [portal] = await createPortal({
    name: `Docs test ${Date.now()}-${Math.random()}`,
  });
  createdPortalIds.push(portal.id);
  return portal;
}

describe("documents composites", () => {
  it("flags ID-looking filenames", () => {
    expect(looksLikeIdDocument("passport-scan.jpg")).toBe(true);
    expect(looksLikeIdDocument("drivers-licence.png")).toBe(true);
    expect(looksLikeIdDocument("hotel-confirmation.pdf")).toBe(false);
    expect(looksLikeIdDocument("flight-itinerary.jpg")).toBe(false);
  });

  it("blocks an ID upload without acknowledgement, allows with it", async () => {
    const portal = await makePortal();
    const file = new NodeFile([new Uint8Array(PNG_1PX)], "passport.pdf", { type: "application/pdf" }) as unknown as File;
    await expect(
      uploadDocumentComposite({ portalId: portal.id, file })
    ).rejects.toThrow(MobileApiError);
    const ok = await uploadDocumentComposite({
      portalId: portal.id,
      file,
      acknowledgeNotId: true,
    });
    expect(ok.status).toBe(201);
  });

  it("uploads, deletes with tombstone, and undoes", async () => {
    const portal = await makePortal();
    const file = new NodeFile([new Uint8Array(PNG_1PX)], "voucher.pdf", { type: "application/pdf" }) as unknown as File;
    const res = await uploadDocumentComposite({ portalId: portal.id, file });
    const doc = (res.payload as { document: { id: number; title: string } }).document;
    expect(doc.title).toBe("voucher");
    expect(await getPortalDocuments(portal.id)).toHaveLength(1);

    const del = await deleteDocumentComposite(portal.id, doc.id);
    const tombstoneId = (del.payload as { tombstoneId: number }).tombstoneId;
    expect(tombstoneId).toBeGreaterThan(0);
    expect(await getPortalDocuments(portal.id)).toHaveLength(0);

    const undo = withIdempotency({
      key: randomUUID(),
      endpoint: `POST /api/m/undo/${tombstoneId}`,
      userId: 1,
      body: {},
      execute: (tx) => undoTombstoneComposite(tx, tombstoneId),
    });
    expect((undo.payload as { restored: boolean }).restored).toBe(true);
    expect(await getPortalDocuments(portal.id)).toHaveLength(1);
  });
});

describe("uploadDocumentComposite friendly saveFile errors (Risky #54)", () => {
  it("surfaces the plain-words unreadable message for a corrupt photo", async () => {
    const portal = await makePortal();
    // PNG magic + padding: file-type sniffs "png", sharp then fails
    // to decode it. Pre-fix this surfaced as "That file type isn't
    // supported" (and raw libvips text on the desktop route).
    const corrupt = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.alloc(32),
    ]);
    const file = new NodeFile([new Uint8Array(corrupt)], "beach.png", {
      type: "image/png",
    }) as unknown as File;
    await expect(
      uploadDocumentComposite({ portalId: portal.id, file })
    ).rejects.toThrow("That photo could not be read. Please try a different one.");
  });
});
