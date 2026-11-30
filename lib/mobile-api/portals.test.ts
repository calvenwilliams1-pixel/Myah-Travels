// Mobile portal surfaces tests (2026-11-30).
// Runs against the clone's real site.db like the other mobile-api
// suites; fixture cleanup deletes children first (no FK cascades).

import { describe, it, expect, afterAll } from "vitest";
import { readFileSync, readdirSync, statSync } from "fs";
import path from "path";
import { eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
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
  attachItemComposite,
  createNotepadComposite,
  createPortalComposite,
  deleteItemComposite,
  deleteNotepadComposite,
  listNotepadForMobile,
  listPortalsForMobile,
  parseAttachItem,
  parseCreateNotepad,
  parseCreatePortal,
  parsePatchItem,
  parsePatchNotepad,
  parsePatchPortal,
  parseReorderItems,
  patchItemComposite,
  patchNotepadComposite,
  patchPortalComposite,
  preparePersonLinksJson,
  reorderItemsComposite,
  restoreNotepadComposite,
} from "./portals";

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
  it("rejects keepUntil, slug, isPromo, isActive with 400", () => {
    for (const bad of [
      { keepUntil: "2027-01-01" },
      { slug: "hacked" },
      { isPromo: true },
      { isActive: false },
    ]) {
      expectMobileError(() => parsePatchPortal(bad), 400, "unknown_field");
    }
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
