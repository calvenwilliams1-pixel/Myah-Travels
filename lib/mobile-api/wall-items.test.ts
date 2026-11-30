// Wall item display-mode tests (2026-11-30): PATCH displayMode
// guards, explicit mode on new attachments, resolved modes in the
// mobile list. Runs against the clone's real site.db.

import { describe, it, expect, afterAll } from "vitest";
import { eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { contentLibrary, itineraries, portalItems, portals } from "@/drizzle/schema";
import { createPortal } from "@/lib/portal";
import { createItinerary } from "@/lib/itineraries";
import { addPortalSpecificItem } from "@/lib/portal-items";
import { MobileApiError } from "./index";
import {
  attachItemComposite,
  listItemsForMobile,
  parseAttachItem,
  parsePatchItem,
  patchItemComposite,
} from "./portals";

const portalIds: number[] = [];
const libraryIds: number[] = [];
const itineraryIds: number[] = [];
const uniq = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

function tx<T>(fn: (tx: any) => T): T {
  return db.transaction(fn, { behavior: "immediate" });
}

async function makePortal() {
  const [portal] = await createPortal({ name: `Wall items test ${uniq()}` });
  portalIds.push(portal.id);
  return portal;
}

async function makeLibraryItem(type: string, extra?: Record<string, unknown>) {
  const [row] = await db
    .insert(contentLibrary)
    .values({
      title: `Lib ${type} ${uniq()}`,
      type,
      category: "guide",
      textContent: type === "text" ? "hello" : null,
      filePath: type === "text" ? null : `general/test-${uniq()}.${type === "pdf" ? "pdf" : "webp"}`,
      ...extra,
    })
    .returning();
  libraryIds.push(row.id);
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
  throw new Error(`Expected MobileApiError ${status}, but nothing was thrown`);
}

afterAll(async () => {
  for (const id of portalIds) {
    await db.delete(portalItems).where(eq(portalItems.portalId, id));
  }
  if (portalIds.length > 0) {
    await db.delete(portals).where(inArray(portals.id, portalIds));
  }
  if (libraryIds.length > 0) {
    await db.delete(contentLibrary).where(inArray(contentLibrary.id, libraryIds));
  }
  if (itineraryIds.length > 0) {
    await db.delete(itineraries).where(inArray(itineraries.id, itineraryIds));
  }
});

describe("attach writes an explicit display mode", () => {
  it("image/text attach as full, pdf as card", async () => {
    const portal = await makePortal();
    const image = await makeLibraryItem("image");
    const text = await makeLibraryItem("text");
    const pdf = await makeLibraryItem("pdf");
    for (const lib of [image, text, pdf]) {
      tx((t) => attachItemComposite(t, portal.id, parseAttachItem({ contentLibraryId: lib.id })));
    }
    const rows = await db.select().from(portalItems).where(eq(portalItems.portalId, portal.id));
    const byLib = new Map(rows.map((r) => [r.contentLibraryId, r.displayMode]));
    expect(byLib.get(image.id)).toBe("full");
    expect(byLib.get(text.id)).toBe("full");
    expect(byLib.get(pdf.id)).toBe("card");
  });
});

describe("patchItem displayMode", () => {
  it("rejects full for pdf items (400)", async () => {
    const portal = await makePortal();
    const pdf = await makeLibraryItem("pdf");
    const res = tx((t) =>
      attachItemComposite(t, portal.id, parseAttachItem({ contentLibraryId: pdf.id }))
    );
    const itemId = (res.payload as { itemId: number }).itemId;
    expectMobileError(
      () => tx((t) => patchItemComposite(t, portal.id, itemId, parsePatchItem({ displayMode: "full" }))),
      400,
      "invalid_display_mode"
    );
  });

  it("rejects full for office files stored as pdf type (400)", async () => {
    const portal = await makePortal();
    const docx = await makeLibraryItem("pdf", { filePath: `general/test-${uniq()}.docx` });
    const res = tx((t) =>
      attachItemComposite(t, portal.id, parseAttachItem({ contentLibraryId: docx.id }))
    );
    const itemId = (res.payload as { itemId: number }).itemId;
    expectMobileError(
      () => tx((t) => patchItemComposite(t, portal.id, itemId, parsePatchItem({ displayMode: "full" }))),
      400,
      "invalid_display_mode"
    );
  });

  it("rejects full for itinerary items (400)", async () => {
    const portal = await makePortal();
    const [itinerary] = await createItinerary(portal.id, `Wall test ${uniq()}`);
    itineraryIds.push(itinerary.id);
    const [item] = await db
      .insert(portalItems)
      .values({ portalId: portal.id, sourceType: "itinerary", itineraryId: itinerary.id, position: 0 })
      .returning();
    expectMobileError(
      () => tx((t) => patchItemComposite(t, portal.id, item.id, parsePatchItem({ displayMode: "full" }))),
      400,
      "invalid_display_mode"
    );
  });

  it("accepts card/full for images and text, null clears to default", async () => {
    const portal = await makePortal();
    const image = await makeLibraryItem("image");
    const res = tx((t) =>
      attachItemComposite(t, portal.id, parseAttachItem({ contentLibraryId: image.id }))
    );
    const itemId = (res.payload as { itemId: number }).itemId;
    const carded = tx((t) =>
      patchItemComposite(t, portal.id, itemId, parsePatchItem({ displayMode: "card" }))
    );
    expect((carded.payload as { displayMode: string }).displayMode).toBe("card");
    const cleared = tx((t) =>
      patchItemComposite(t, portal.id, itemId, parsePatchItem({ displayMode: null }))
    );
    // Image default is full.
    expect((cleared.payload as { displayMode: string }).displayMode).toBe("full");
  });

  it("still accepts the legacy isVisible-only patch", async () => {
    const portal = await makePortal();
    const text = await makeLibraryItem("text");
    const res = tx((t) =>
      attachItemComposite(t, portal.id, parseAttachItem({ contentLibraryId: text.id }))
    );
    const itemId = (res.payload as { itemId: number }).itemId;
    const patched = tx((t) =>
      patchItemComposite(t, portal.id, itemId, parsePatchItem({ isVisible: false }))
    );
    expect((patched.payload as { isVisible: boolean }).isVisible).toBe(false);
  });

  it("rejects an empty patch", () => {
    expectMobileError(() => parsePatchItem({}), 422, "validation_failed");
  });
});

describe("patchItem title/description", () => {
  it("edits portal_specific items", async () => {
    const portal = await makePortal();
    const [item] = await addPortalSpecificItem(portal.id, {
      title: "Old title",
      type: "text",
      textContent: "body",
    });
    const patched = tx((t) =>
      patchItemComposite(
        t,
        portal.id,
        item.id,
        parsePatchItem({ title: "New title", description: "A note" })
      )
    );
    expect(patched.status).toBe(200);
    const [row] = await db.select().from(portalItems).where(eq(portalItems.id, item.id));
    expect(row.title).toBe("New title");
    expect(row.description).toBe("A note");
  });

  it("rejects title edits on library attachments (400)", async () => {
    const portal = await makePortal();
    const text = await makeLibraryItem("text");
    const res = tx((t) =>
      attachItemComposite(t, portal.id, parseAttachItem({ contentLibraryId: text.id }))
    );
    const itemId = (res.payload as { itemId: number }).itemId;
    expectMobileError(
      () => tx((t) => patchItemComposite(t, portal.id, itemId, parsePatchItem({ title: "Nope" }))),
      400,
      "invalid_field"
    );
  });
});

describe("listItemsForMobile display modes", () => {
  it("resolves NULL rows to per-type defaults and flags canBeFull", async () => {
    const portal = await makePortal();
    // Pre-0043 style rows: displayMode NULL.
    await db.insert(portalItems).values([
      { portalId: portal.id, sourceType: "portal_specific", type: "image", title: "img", filePath: "general/x.webp", position: 0 },
      { portalId: portal.id, sourceType: "portal_specific", type: "pdf", title: "pdf", filePath: "general/x.pdf", position: 1 },
      { portalId: portal.id, sourceType: "portal_specific", type: "text", title: "txt", textContent: "hi", position: 2 },
    ]);
    const { items } = await listItemsForMobile(portal.id);
    const byTitle = new Map(items.map((i) => [i.title, i]));
    expect(byTitle.get("img")?.displayMode).toBe("full");
    expect(byTitle.get("img")?.canBeFull).toBe(true);
    expect(byTitle.get("pdf")?.displayMode).toBe("card");
    expect(byTitle.get("pdf")?.canBeFull).toBe(false);
    expect(byTitle.get("txt")?.displayMode).toBe("full");
    expect(byTitle.get("txt")?.canBeFull).toBe(true);
  });
});
