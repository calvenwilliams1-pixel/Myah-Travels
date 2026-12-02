// Mobile portal surfaces tests (2026-11-30).
// Runs against the clone's real site.db like the other mobile-api
// suites; fixture cleanup deletes children first (no FK cascades).

import { describe, it, expect, afterAll } from "vitest";
import { readFileSync, readdirSync, statSync } from "fs";
import path from "path";
import { eq, inArray } from "drizzle-orm";
import { db, sqlite } from "@/lib/db";
import {
  contentLibrary,
  idempotencyKeys,
  mobileUndoTombstones,
  notepadEntries,
  people,
  portalItems,
  portalMembers,
  portals,
} from "@/drizzle/schema";
import { MobileApiError, undoTombstoneComposite, withIdempotency } from "./index";
import {
  archivePortalComposite,
  attachItemComposite,
  createNotepadComposite,
  createPortalComposite,
  deleteItemComposite,
  deletePortalComposite,
  deleteNotepadComposite,
  listItemsForMobile,
  listNotepadForMobile,
  listPortalsForMobile,
  parseAttachItem,
  parseCreateNotepad,
  parseCreatePortal,
  parsePatchItem,
  parsePatchNotepad,
  parseItineraryView,
  parsePatchPortal,
  parseReorderItems,
  patchItemComposite,
  patchNotepadComposite,
  patchPortalComposite,
  preparePersonLinksJson,
  reorderItemsComposite,
  restoreNotepadComposite,
  restorePortalComposite,
  setItineraryViewComposite,
} from "./portals";
import { createItinerary } from "@/lib/itineraries";
import { getPortalSessionState } from "@/lib/portal";
import { itineraries, portalSessions } from "@/drizzle/schema";
import { hashToken } from "@/lib/portal";

const portalIds: number[] = [];
const peopleIds: number[] = [];
const libraryIds: number[] = [];
const idemKeys: string[] = [];
const uniq = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

function tx<T>(fn: (tx: any) => T): T {
  return db.transaction(fn, { behavior: "immediate" });
}

function makePortal(name = `Test Portal ${uniq()}`, extra?: Record<string, unknown>) {
  const res = tx((t) =>
    createPortalComposite(t, parseCreatePortal({ name, ...extra }))
  );
  const portal = (res.payload as { portal: { id: number; slug: string } }).portal;
  portalIds.push(portal.id);
  return portal;
}

async function makeMember(portalId: number, name: string) {
  const email = `${uniq()}@example.test`;
  const person = await db
    .insert(people)
    .values({ email, canonicalName: name })
    .returning();
  peopleIds.push(person[0].id);
  const member = await db
    .insert(portalMembers)
    .values({ portalId, email, name, personId: person[0].id })
    .returning();
  return { memberId: member[0].id, personId: person[0].id };
}

async function makeLibraryItem(title = `Guide ${uniq()}`) {
  const row = await db
    .insert(contentLibrary)
    .values({ title, type: "text", category: "guide", textContent: "hello" })
    .returning();
  libraryIds.push(row[0].id);
  return row[0];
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
    await db.delete(notepadEntries).where(eq(notepadEntries.portalId, id));
    await db.delete(portalItems).where(eq(portalItems.portalId, id));
    await db.delete(portalMembers).where(eq(portalMembers.portalId, id));
    await db.delete(mobileUndoTombstones).where(eq(mobileUndoTombstones.portalId, id));
  }
  if (portalIds.length > 0) {
    await db.delete(portals).where(inArray(portals.id, portalIds));
  }
  if (libraryIds.length > 0) {
    await db.delete(contentLibrary).where(inArray(contentLibrary.id, libraryIds));
  }
  if (peopleIds.length > 0) {
    await db.delete(people).where(inArray(people.id, peopleIds));
  }
  if (idemKeys.length > 0) {
    await db.delete(idempotencyKeys).where(inArray(idempotencyKeys.key, idemKeys));
  }
});

describe("portal create + list", () => {
  it("creates with auto slug and heroTitle = name", () => {
    const name = `Amalfi Coast ${uniq()}`;
    const portal = makePortal(name);
    expect(portal.slug.length).toBeGreaterThan(0);
    expect(portal.slug).not.toContain(" ");
  });

  it("suffixes slug collisions", () => {
    const name = `Collision Trip ${uniq()}`;
    const first = makePortal(name);
    const second = makePortal(name);
    expect(second.slug).toBe(`${first.slug}-2`);
  });

  it("create is idempotent under replay (outbox/double-tap safe)", () => {
    const key = crypto.randomUUID();
    idemKeys.push(key);
    const input = parseCreatePortal({ name: `Idem Portal ${uniq()}` });
    const first = withIdempotency({
      key,
      endpoint: "POST /api/m/portals",
      userId: 2,
      body: input,
      execute: (t) => createPortalComposite(t, input),
    });
    const second = withIdempotency({
      key,
      endpoint: "POST /api/m/portals",
      userId: 2,
      body: input,
      execute: (t) => createPortalComposite(t, input),
    });
    const firstId = (first.payload as { portal: { id: number } }).portal.id;
    const secondId = (second.payload as { portal: { id: number } }).portal.id;
    portalIds.push(firstId);
    expect(secondId).toBe(firstId);
    expect(second.replayed).toBe(true);
  });

  it("list pins the promo portal first", async () => {
    const promo = await db
      .insert(portals)
      .values({
        name: `Promo ${uniq()}`,
        slug: `promo-${uniq()}`,
        isPromo: true,
        isActive: true,
      })
      .returning();
    portalIds.push(promo[0].id);
    makePortal();
    const { portals: list } = await listPortalsForMobile();
    const mine = list.filter((p) => portalIds.includes(p.id));
    expect(mine[0].id).toBe(promo[0].id);
    expect(mine[0].isPromo).toBe(true);
  });
});

describe("portal patch allowlist", () => {
  it("rejects slug, isPromo, isActive with 400 (keepUntil allowed since slice C)", () => {
    for (const bad of [
      { slug: "hacked" },
      { isPromo: true },
      { isActive: false },
    ]) {
      expectMobileError(() => parsePatchPortal(bad), 400, "unknown_field");
    }
    expect(parsePatchPortal({ keepUntil: "2027-01-01" }).keepUntil).toBe("2027-01-01");
    expect(parsePatchPortal({ keepUntil: null }).keepUntil).toBeNull();
  });

  it("keepUntil sets, clears back to the default, and drives purgeDate", async () => {
    const portal = makePortal(undefined, {
      departureDate: "2027-06-01",
      returnDate: "2027-06-10",
    });
    tx((t) =>
      patchPortalComposite(t, portal.id, parsePatchPortal({ keepUntil: "2027-12-25" }))
    );
    let row = (await db.select().from(portals).where(eq(portals.id, portal.id)))[0];
    expect(row.keepUntil).toBe("2027-12-25");

    const res = tx((t) =>
      patchPortalComposite(t, portal.id, parsePatchPortal({ keepUntil: null }))
    );
    row = (await db.select().from(portals).where(eq(portals.id, portal.id)))[0];
    expect(row.keepUntil).toBeNull();
    const payload = res.payload as { portal: { purgeDate: string; keepUntil: string | null } };
    expect(payload.portal.keepUntil).toBeNull();
    // Default again: return + 90 days.
    expect(payload.portal.purgeDate).toBe("2027-09-08");
  });

  it("partial patch leaves other fields alone and never touches slug", async () => {
    const portal = makePortal(undefined, {
      departureDate: "2027-06-01",
      returnDate: "2027-06-10",
    });
    const before = await db.select().from(portals).where(eq(portals.id, portal.id));
    tx((t) =>
      patchPortalComposite(t, portal.id, parsePatchPortal({ heroTitle: "New Cover" }))
    );
    const after = await db.select().from(portals).where(eq(portals.id, portal.id));
    expect(after[0].heroTitle).toBe("New Cover");
    expect(after[0].departureDate).toBe("2027-06-01");
    expect(after[0].returnDate).toBe("2027-06-10");
    expect(after[0].slug).toBe(before[0].slug);

    tx((t) =>
      patchPortalComposite(t, portal.id, parsePatchPortal({ name: "Renamed Trip" }))
    );
    const renamed = await db.select().from(portals).where(eq(portals.id, portal.id));
    expect(renamed[0].name).toBe("Renamed Trip");
    expect(renamed[0].slug).toBe(before[0].slug);
  });

  it("refuses writes to an archived portal with 409", async () => {
    const portal = makePortal();
    await db
      .update(portals)
      .set({ isActive: false, archivedAt: new Date().toISOString() })
      .where(eq(portals.id, portal.id));
    expectMobileError(
      () =>
        tx((t) =>
          patchPortalComposite(t, portal.id, parsePatchPortal({ name: "Nope" }))
        ),
      409,
      "portal_archived"
    );
  });
});

describe("notepad", () => {
  it("creates a note and resolves a member-name tag to a person link", async () => {
    const portal = makePortal();
    const { personId } = await makeMember(portal.id, "Sarah Miller");
    const links = await preparePersonLinksJson(portal.id, "Sarah Miller, flights");
    const res = tx((t) =>
      createNotepadComposite(
        t,
        portal.id,
        parseCreateNotepad({ content: "Sarah lands at 4pm", tags: "Sarah Miller, flights" }),
        links
      )
    );
    const entry = (res.payload as { entry: { personLinks: { tag: string; personId: number | null }[] } }).entry;
    expect(entry.personLinks).toContainEqual({ tag: "Sarah Miller", personId });
    expect(entry.personLinks).toContainEqual({ tag: "flights", personId: null });
  });

  it("outbox flush-twice creates exactly one entry (idempotency replay)", async () => {
    const portal = makePortal();
    const key = crypto.randomUUID();
    idemKeys.push(key);
    const input = parseCreateNotepad({ content: `Queued note ${uniq()}` });
    const links = await preparePersonLinksJson(portal.id, input.tags);
    const run = () =>
      withIdempotency({
        key,
        endpoint: `POST /api/m/portals/${portal.id}/notepad`,
        userId: 2,
        body: input,
        execute: (t) => createNotepadComposite(t, portal.id, input, links),
      });
    const first = run();
    const second = run();
    expect(second.replayed).toBe(true);
    const rows = await db
      .select()
      .from(notepadEntries)
      .where(eq(notepadEntries.portalId, portal.id));
    expect(rows.length).toBe(1);
    expect((second.payload as { entry: { id: number } }).entry.id).toBe(rows[0].id);
    void first;
  });

  it("patch is expectedUpdatedAt-checked (stale → 409)", async () => {
    const portal = makePortal();
    const links = await preparePersonLinksJson(portal.id, null);
    const created = tx((t) =>
      createNotepadComposite(t, portal.id, parseCreateNotepad({ content: "v1" }), links)
    );
    const entry = (created.payload as { entry: { id: number; updatedAt: string } }).entry;

    expectMobileError(
      () =>
        tx((t) =>
          patchNotepadComposite(
            t,
            portal.id,
            entry.id,
            parsePatchNotepad({ content: "v2", expectedUpdatedAt: "1999-01-01T00:00:00.000Z" }),
            undefined
          )
        ),
      409,
      "stale_edit"
    );

    const ok = tx((t) =>
      patchNotepadComposite(
        t,
        portal.id,
        entry.id,
        parsePatchNotepad({ content: "v2", expectedUpdatedAt: entry.updatedAt }),
        undefined
      )
    );
    expect((ok.payload as { entry: { content: string } }).entry.content).toBe("v2");
  });

  it("IDOR: an entry from another portal reads as missing", async () => {
    const a = makePortal();
    const b = makePortal();
    const links = await preparePersonLinksJson(a.id, null);
    const created = tx((t) =>
      createNotepadComposite(t, a.id, parseCreateNotepad({ content: "private" }), links)
    );
    const entry = (created.payload as { entry: { id: number; updatedAt: string } }).entry;

    expectMobileError(
      () =>
        tx((t) =>
          patchNotepadComposite(
            t,
            b.id,
            entry.id,
            parsePatchNotepad({ content: "hijack", expectedUpdatedAt: entry.updatedAt }),
            undefined
          )
        ),
      404,
      "note_not_found"
    );
    expectMobileError(
      () => tx((t) => deleteNotepadComposite(t, b.id, entry.id)),
      404,
      "note_not_found"
    );
  });

  it("soft-delete + restore round-trips", async () => {
    const portal = makePortal();
    const links = await preparePersonLinksJson(portal.id, null);
    const created = tx((t) =>
      createNotepadComposite(t, portal.id, parseCreateNotepad({ content: "bye" }), links)
    );
    const entry = (created.payload as { entry: { id: number } }).entry;
    tx((t) => deleteNotepadComposite(t, portal.id, entry.id));
    let list = await listNotepadForMobile(portal.id);
    expect(list.entries.some((e) => e.id === entry.id)).toBe(false);
    tx((t) => restoreNotepadComposite(t, portal.id, entry.id));
    list = await listNotepadForMobile(portal.id);
    expect(list.entries.some((e) => e.id === entry.id)).toBe(true);
  });

  it("search escapes LIKE wildcards", async () => {
    const portal = makePortal();
    const links = await preparePersonLinksJson(portal.id, null);
    tx((t) =>
      createNotepadComposite(
        t,
        portal.id,
        parseCreateNotepad({ content: "100% sure about the ferry" }),
        links
      )
    );
    tx((t) =>
      createNotepadComposite(
        t,
        portal.id,
        parseCreateNotepad({ content: "plain note about trains" }),
        links
      )
    );
    const hit = await listNotepadForMobile(portal.id, "100%");
    expect(hit.entries.length).toBe(1);
    const pct = await listNotepadForMobile(portal.id, "%");
    expect(pct.entries.length).toBe(1); // literal %, not match-all
    const under = await listNotepadForMobile(portal.id, "_");
    expect(under.entries.length).toBe(0);
  });
});

describe("wall items", () => {
  it("attach dedupes, visibility toggles, reorder is set-validated", async () => {
    const portal = makePortal();
    const libA = await makeLibraryItem();
    const libB = await makeLibraryItem();

    const first = tx((t) =>
      attachItemComposite(t, portal.id, parseAttachItem({ contentLibraryId: libA.id }))
    );
    expect(first.status).toBe(201);
    const dupe = tx((t) =>
      attachItemComposite(t, portal.id, parseAttachItem({ contentLibraryId: libA.id }))
    );
    expect(dupe.status).toBe(200);
    expect((dupe.payload as { alreadyAttached: boolean }).alreadyAttached).toBe(true);

    tx((t) =>
      attachItemComposite(t, portal.id, parseAttachItem({ contentLibraryId: libB.id }))
    );
    const rows = await db
      .select()
      .from(portalItems)
      .where(eq(portalItems.portalId, portal.id));
    expect(rows.length).toBe(2);
    const [itemA, itemB] = rows.sort((x, y) => (x.position ?? 0) - (y.position ?? 0));

    tx((t) =>
      patchItemComposite(t, portal.id, itemA.id, parsePatchItem({ isVisible: false }))
    );
    const afterToggle = await db
      .select()
      .from(portalItems)
      .where(eq(portalItems.id, itemA.id));
    expect(afterToggle[0].isVisible).toBe(false);

    // Stale set (missing an id) → 409.
    expectMobileError(
      () =>
        tx((t) =>
          reorderItemsComposite(
            t,
            portal.id,
            parseReorderItems({ itemIds: [itemA.id] })
          )
        ),
      409,
      "order_changed"
    );

    tx((t) =>
      reorderItemsComposite(
        t,
        portal.id,
        parseReorderItems({ itemIds: [itemB.id, itemA.id] })
      )
    );
    const reordered = await db
      .select()
      .from(portalItems)
      .where(eq(portalItems.portalId, portal.id));
    const byId = new Map(reordered.map((r) => [r.id, r.position]));
    expect(byId.get(itemB.id)).toBe(0);
    expect(byId.get(itemA.id)).toBe(1);
  });

  it("IDOR: an item from another portal reads as missing", async () => {
    const a = makePortal();
    const b = makePortal();
    const lib = await makeLibraryItem();
    tx((t) => attachItemComposite(t, a.id, parseAttachItem({ contentLibraryId: lib.id })));
    const rows = await db
      .select()
      .from(portalItems)
      .where(eq(portalItems.portalId, a.id));
    expectMobileError(
      () =>
        tx((t) =>
          patchItemComposite(t, b.id, rows[0].id, parsePatchItem({ isVisible: false }))
        ),
      404,
      "item_not_found"
    );
    expectMobileError(
      () => tx((t) => deleteItemComposite(t, b.id, rows[0].id)),
      404,
      "item_not_found"
    );
  });

  it("delete snapshots a tombstone and Undo restores id + position", async () => {
    const portal = makePortal();
    const lib = await makeLibraryItem();
    tx((t) => attachItemComposite(t, portal.id, parseAttachItem({ contentLibraryId: lib.id })));
    const rows = await db
      .select()
      .from(portalItems)
      .where(eq(portalItems.portalId, portal.id));
    const item = rows[0];

    const deleted = tx((t) => deleteItemComposite(t, portal.id, item.id));
    const tombstoneId = (deleted.payload as { tombstoneId: number }).tombstoneId;
    const gone = await db
      .select()
      .from(portalItems)
      .where(eq(portalItems.id, item.id));
    expect(gone.length).toBe(0);

    tx((t) => undoTombstoneComposite(t, tombstoneId));
    const back = await db
      .select()
      .from(portalItems)
      .where(eq(portalItems.id, item.id));
    expect(back.length).toBe(1);
    expect(back[0].position).toBe(item.position);
    expect(back[0].portalId).toBe(portal.id);
  });
});

describe("notes never reach clients", () => {
  it("client portal + preview sources never reference the notepad", () => {
    const roots = [
      path.join(process.cwd(), "app/portal"),
      path.join(process.cwd(), "components/portal"),
      path.join(process.cwd(), "app/m/(bare)/portals/[id]/preview"),
    ];
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const full = path.join(dir, name);
        if (statSync(full).isDirectory()) walk(full);
        else if (/\.(ts|tsx)$/.test(name)) {
          const src = readFileSync(full, "utf8");
          if (/notepad/i.test(src)) offenders.push(full);
        }
      }
    };
    for (const root of roots) walk(root);
    expect(offenders).toEqual([]);
  });
});

describe("portal lifecycle composites (slice C)", () => {
  it("archives, restores, deletes (soft) and restores again", async () => {
    const portal = makePortal();
    const arch = await archivePortalComposite(portal.id);
    expect(arch.status).toBe(200);
    let row = (await db.select().from(portals).where(eq(portals.id, portal.id)))[0];
    expect(row.isActive).toBe(false);
    expect(row.archivedAt).not.toBeNull();

    // Archived portals show in their own list, not the active one.
    const lists = await listPortalsForMobile();
    expect(lists.portals.map((x) => x.id)).not.toContain(portal.id);
    expect(lists.archived.map((x) => x.id)).toContain(portal.id);

    await restorePortalComposite(portal.id);
    row = (await db.select().from(portals).where(eq(portals.id, portal.id)))[0];
    expect(row.isActive).toBe(true);
    expect(row.archivedAt).toBeNull();

    await deletePortalComposite(portal.id);
    row = (await db.select().from(portals).where(eq(portals.id, portal.id)))[0];
    expect(row.deletedAt).not.toBeNull();
    const lists2 = await listPortalsForMobile();
    expect(lists2.deleted.map((x) => x.id)).toContain(portal.id);

    await restorePortalComposite(portal.id);
    row = (await db.select().from(portals).where(eq(portals.id, portal.id)))[0];
    expect(row.deletedAt).toBeNull();
    expect(row.isActive).toBe(true);
  });

  it("archiving keeps session rows so installed apps read paused, not expired", async () => {
    const portal = makePortal();
    const { memberId } = await makeMember(portal.id, "Session Keeper");
    const rawSession = `sess-${uniq()}`;
    await db.insert(portalSessions).values({
      id: hashToken(rawSession),
      portalId: portal.id,
      memberId,
      expiresAt: new Date(Date.now() + 86400000).toISOString(),
    });
    await archivePortalComposite(portal.id);
    const { state, session } = await getPortalSessionState(rawSession, { id: portal.id });
    expect(session).toBeDefined();
    expect(state).toBe("ok"); // page turns ok + inactive portal into paused
    await db.delete(portalSessions).where(eq(portalSessions.portalId, portal.id));
  });
});

describe("itinerary view toggles (slice C)", () => {
  async function makeItinerary(portalId: number) {
    const [itin] = await createItinerary(portalId, `Views ${uniq()}`);
    return itin;
  }

  it("on attaches, off hides, on again unhides the same row", async () => {
    const portal = makePortal();
    const itin = await makeItinerary(portal.id);
    const on = tx((t) =>
      setItineraryViewComposite(t, portal.id, parseItineraryView({ itineraryId: itin.id, viewType: "glance", on: true }))
    );
    const itemId = (on.payload as { itemId: number }).itemId;
    let row = (await db.select().from(portalItems).where(eq(portalItems.id, itemId)))[0];
    expect(row.sourceType).toBe("itinerary_glance");
    expect(row.isVisible).toBe(true);

    tx((t) =>
      setItineraryViewComposite(t, portal.id, parseItineraryView({ itineraryId: itin.id, viewType: "glance", on: false }))
    );
    row = (await db.select().from(portalItems).where(eq(portalItems.id, itemId)))[0];
    expect(row.isVisible).toBe(false);

    const onAgain = tx((t) =>
      setItineraryViewComposite(t, portal.id, parseItineraryView({ itineraryId: itin.id, viewType: "glance", on: true }))
    );
    expect((onAgain.payload as { itemId: number }).itemId).toBe(itemId);
    row = (await db.select().from(portalItems).where(eq(portalItems.id, itemId)))[0];
    expect(row.isVisible).toBe(true);

    await db.delete(portalItems).where(eq(portalItems.portalId, portal.id));
    await db.delete(itineraries).where(eq(itineraries.id, itin.id));
  });

  it("refuses an itinerary from another portal (IDOR guard)", async () => {
    const portal = makePortal();
    const other = makePortal();
    const itin = await makeItinerary(other.id);
    expectMobileError(
      () =>
        tx((t) =>
          setItineraryViewComposite(t, portal.id, parseItineraryView({ itineraryId: itin.id, viewType: "today", on: true }))
        ),
      404,
      "itinerary_not_found"
    );
    await db.delete(itineraries).where(eq(itineraries.id, itin.id));
  });

  it("duplicate rows flip together on toggle off/on (pass1-itinerary R5)", async () => {
    // Duplicates can only be manufactured with the 0049 index
    // dropped; rows are deleted before it is recreated.
    sqlite.exec("DROP INDEX IF EXISTS unq_portal_items_itinerary_view");
    try {
      const portal = makePortal();
      const itin = await makeItinerary(portal.id);
      // Full card so listItemsForMobile reports toggle state.
      await db.insert(portalItems).values({
        portalId: portal.id,
        sourceType: "itinerary",
        itineraryId: itin.id,
        position: 0,
      });
      const on = tx((t) =>
        setItineraryViewComposite(t, portal.id, parseItineraryView({ itineraryId: itin.id, viewType: "glance", on: true }))
      );
      const firstId = (on.payload as { itemId: number }).itemId;
      const [dupe] = await db
        .insert(portalItems)
        .values({ portalId: portal.id, sourceType: "itinerary_glance", itineraryId: itin.id, position: 99 })
        .returning();

      tx((t) =>
        setItineraryViewComposite(t, portal.id, parseItineraryView({ itineraryId: itin.id, viewType: "glance", on: false }))
      );
      let glanceRows = (await db.select().from(portalItems).where(eq(portalItems.itineraryId, itin.id)))
        .filter((r) => r.sourceType === "itinerary_glance");
      expect(glanceRows).toHaveLength(2);
      expect(glanceRows.every((r) => r.isVisible === false)).toBe(true);
      const { itineraryViews } = await listItemsForMobile(portal.id);
      expect(itineraryViews.find((v) => v.itineraryId === itin.id)?.glance).toBe(false);

      const onAgain = tx((t) =>
        setItineraryViewComposite(t, portal.id, parseItineraryView({ itineraryId: itin.id, viewType: "glance", on: true }))
      );
      expect((onAgain.payload as { itemId: number }).itemId).toBe(Math.min(firstId, dupe.id));
      glanceRows = (await db.select().from(portalItems).where(eq(portalItems.itineraryId, itin.id)))
        .filter((r) => r.sourceType === "itinerary_glance");
      expect(glanceRows).toHaveLength(2);
      expect(glanceRows.every((r) => r.isVisible !== false)).toBe(true);

      await db.delete(portalItems).where(eq(portalItems.portalId, portal.id));
      await db.delete(itineraries).where(eq(itineraries.id, itin.id));
    } finally {
      sqlite.exec(
        "CREATE UNIQUE INDEX IF NOT EXISTS unq_portal_items_itinerary_view ON portal_items (portal_id, itinerary_id, source_type) WHERE itinerary_id IS NOT NULL"
      );
    }
  });
});
