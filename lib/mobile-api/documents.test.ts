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

const createdPortalIds: number[] = [];

// 1x1 transparent PNG.
const PNG_1PX = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=",
  "base64"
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
    const file = new File([PNG_1PX], "passport.jpg", { type: "image/jpeg" });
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
    const file = new File([PNG_1PX], "voucher.png", { type: "image/png" });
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
