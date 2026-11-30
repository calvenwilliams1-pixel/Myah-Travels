// Clients & People mobile composites tests (2026-11-30).
// Runs against the clone's real site.db like the other mobile-api
// suites; fixture cleanup deletes children first (no FK cascades).
// Assertions are relative — prod/clone data (3 people) is never
// assumed.

import { describe, it, expect, afterAll } from "vitest";
import { readFileSync } from "fs";
import path from "path";
import { eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  clientAttachments,
  clients,
  idempotencyKeys,
  people,
  personNotes,
  personTripHistory,
} from "@/drizzle/schema";
import { MobileApiError } from "./index";
import { withIdempotencyAsync } from "./people";
import {
  createPersonNoteForMobile,
  deletePersonNoteForMobile,
  getInquiryDetailForMobile,
  getPersonDetailForMobile,
  listInquiriesForMobile,
  listPeopleForMobile,
  parsePatchInquiry,
  patchInquiryForMobile,
  updatePersonNoteForMobile,
} from "./clients";

const clientIds: number[] = [];
const peopleIds: number[] = [];
const idemKeys: string[] = [];
const uniq = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const PREFIX = "zztest-clients-";

async function expectMobileErrorAsync(
  fn: () => Promise<unknown>,
  status: number,
  code?: string
) {
  try {
    await fn();
  } catch (err) {
    expect(err).toBeInstanceOf(MobileApiError);
    const e = err as MobileApiError;
    expect(e.status).toBe(status);
    if (code) expect(e.code).toBe(code);
    return;
  }
  throw new Error(`Expected MobileApiError ${status}, but nothing was thrown`);
}

async function makeInquiry(overrides: Partial<typeof clients.$inferInsert> = {}) {
  const tag = uniq();
  const rows = await db
    .insert(clients)
    .values({
      fullName: `${PREFIX}${tag}`,
      email: `${PREFIX}${tag}@example.com`,
      phone: "555-0100",
      destination: "Japan",
      status: "new",
      consentToContact: true,
      consentGivenAt: "2026-03-03T12:00:00.000Z",
      consentIp: "203.0.113.9",
      consentVersion: "privacy-policy-v1",
      ...overrides,
    })
    .returning();
  clientIds.push(rows[0].id);
  return rows[0];
}

async function makePerson(overrides: Partial<typeof people.$inferInsert> = {}) {
  const tag = uniq();
  const rows = await db
    .insert(people)
    .values({
      email: `${PREFIX}${tag}@example.com`,
      canonicalName: `${PREFIX}${tag}`,
      ...overrides,
    })
    .returning();
  peopleIds.push(rows[0].id);
  return rows[0];
}

afterAll(async () => {
  if (peopleIds.length > 0) {
    await db.delete(personNotes).where(inArray(personNotes.personId, peopleIds));
    await db.delete(personTripHistory).where(inArray(personTripHistory.personId, peopleIds));
  }
  if (clientIds.length > 0) {
    await db.delete(clientAttachments).where(inArray(clientAttachments.clientId, clientIds));
  }
  if (peopleIds.length > 0) {
    await db.delete(people).where(inArray(people.id, peopleIds));
  }
  if (clientIds.length > 0) {
    await db.delete(clients).where(inArray(clients.id, clientIds));
  }
  if (idemKeys.length > 0) {
    await db.delete(idempotencyKeys).where(inArray(idempotencyKeys.key, idemKeys));
  }
});

describe("inquiry list", () => {
  it("list items carry no email, phone or notes", async () => {
    const inquiry = await makeInquiry({ notes: "secret note" });
    const result = await listInquiriesForMobile({ q: inquiry.fullName });
    const item = result.items.find((i) => i.id === inquiry.id);
    expect(item).toBeTruthy();
    expect(Object.keys(item!).sort()).toEqual(
      ["createdAt", "destination", "fullName", "hasAttachments", "id", "status"].sort()
    );
    expect(JSON.stringify(result)).not.toContain("secret note");
    expect(JSON.stringify(result)).not.toContain("@example.com");
    expect(JSON.stringify(result)).not.toContain("555-0100");
  });

  it("search escapes LIKE wildcards", async () => {
    await makeInquiry();
    const result = await listInquiriesForMobile({ q: "%" });
    expect(result.items.length).toBe(0);
    const underscore = await listInquiriesForMobile({ q: "_" });
    expect(underscore.items.length).toBe(0);
  });

  it("keyset pagination walks newest-first without repeats", async () => {
    const a = await makeInquiry({ createdAt: "2026-01-01 10:00:00" });
    const b = await makeInquiry({ createdAt: "2026-01-02 10:00:00" });
    const c = await makeInquiry({ createdAt: "2026-01-03 10:00:00" });
    const tag = a.fullName.slice(PREFIX.length, PREFIX.length + 4);
    void tag;
    const page1 = await listInquiriesForMobile({ q: PREFIX, limit: 2 });
    expect(page1.items.length).toBe(2);
    expect(page1.nextCursor).toBeTruthy();
    const page2 = await listInquiriesForMobile({
      q: PREFIX,
      limit: 50,
      cursor: page1.nextCursor,
    });
    const seen = new Set([...page1.items, ...page2.items].map((i) => i.id));
    expect(seen.has(a.id)).toBe(true);
    expect(seen.has(b.id)).toBe(true);
    expect(seen.has(c.id)).toBe(true);
    const ids = [...page1.items, ...page2.items].map((i) => i.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("counts exclude soft-deleted and anonymized rows", async () => {
    const before = await listInquiriesForMobile({});
    const gone = await makeInquiry({ deletedAt: "2026-01-01T00:00:00.000Z" });
    const anon = await makeInquiry({ isAnonymized: true });
    const after = await listInquiriesForMobile({});
    expect(after.counts.new).toBe(before.counts.new);
    expect(after.items.some((i) => i.id === gone.id)).toBe(false);
    expect(after.items.some((i) => i.id === anon.id)).toBe(false);
  });
});

describe("inquiry detail", () => {
  it("consent payload has no IP or version", async () => {
    const inquiry = await makeInquiry();
    const detail = await getInquiryDetailForMobile(inquiry.id);
    expect(detail.consent).toEqual({ given: true, at: "2026-03-03T12:00:00.000Z" });
    const json = JSON.stringify(detail);
    expect(json).not.toContain("203.0.113.9");
    expect(json).not.toContain("privacy-policy-v1");
    expect(detail.person).toBeNull();
  });

  it("404s on deleted and anonymized inquiries", async () => {
    const gone = await makeInquiry({ deletedAt: "2026-01-01T00:00:00.000Z" });
    await expectMobileErrorAsync(() => getInquiryDetailForMobile(gone.id), 404);
    const anon = await makeInquiry({ isAnonymized: true });
    await expectMobileErrorAsync(() => getInquiryDetailForMobile(anon.id), 404);
    await expectMobileErrorAsync(() => getInquiryDetailForMobile(999999999), 404);
  });

  it("duplicate hint excludes self and caps at 3", async () => {
    const email = `${PREFIX}dup-${uniq()}@example.com`;
    const first = await makeInquiry({ email });
    await makeInquiry({ email });
    await makeInquiry({ email });
    await makeInquiry({ email });
    await makeInquiry({ email });
    const detail = await getInquiryDetailForMobile(first.id);
    expect(detail.possibleDuplicates.length).toBe(3);
    expect(detail.possibleDuplicates.some((d) => d.id === first.id)).toBe(false);
  });

  it("links the person by inquiryId, then by email", async () => {
    const inquiry = await makeInquiry();
    const person = await makePerson({ inquiryId: inquiry.id });
    const byLink = await getInquiryDetailForMobile(inquiry.id);
    expect(byLink.person?.id).toBe(person.id);

    const inquiry2 = await makeInquiry();
    const person2 = await makePerson({ email: inquiry2.email! });
    const byEmail = await getInquiryDetailForMobile(inquiry2.id);
    expect(byEmail.person?.id).toBe(person2.id);
  });
});

describe("inquiry PATCH", () => {
  it("status patch leaves notes byte-identical", async () => {
    const inquiry = await makeInquiry({ notes: "keep me exactly" });
    const result = await patchInquiryForMobile(inquiry.id, { status: "contacted" });
    expect(result.status).toBe(200);
    const rows = await db.select().from(clients).where(eq(clients.id, inquiry.id));
    expect(rows[0].notes).toBe("keep me exactly");
    expect(rows[0].status).toBe("contacted");
  });

  it("notes patch leaves status alone and trims", async () => {
    const inquiry = await makeInquiry({ status: "booked" });
    await patchInquiryForMobile(inquiry.id, { notes: "  hello  " });
    const rows = await db.select().from(clients).where(eq(clients.id, inquiry.id));
    expect(rows[0].notes).toBe("hello");
    expect(rows[0].status).toBe("booked");
  });

  it("wrong-id patch 404s and never upserts", async () => {
    const before = await db.select().from(clients);
    await expectMobileErrorAsync(
      () => patchInquiryForMobile(999999999, { status: "contacted" }),
      404
    );
    const after = await db.select().from(clients);
    expect(after.length).toBe(before.length);
  });

  it("stale expectedUpdatedAt 409s with current fields", async () => {
    const inquiry = await makeInquiry();
    await patchInquiryForMobile(inquiry.id, { status: "contacted" });
    try {
      await patchInquiryForMobile(inquiry.id, {
        status: "booked",
        expectedUpdatedAt: inquiry.updatedAt,
      });
      throw new Error("expected 409");
    } catch (err) {
      expect(err).toBeInstanceOf(MobileApiError);
      const e = err as MobileApiError;
      expect(e.status).toBe(409);
      expect(e.code).toBe("stale_edit");
      expect(e.fields?.currentStatus).toBe("contacted");
    }
    const rows = await db.select().from(clients).where(eq(clients.id, inquiry.id));
    expect(rows[0].status).toBe("contacted");
  });

  it("notes lock once a person is linked", async () => {
    const inquiry = await makeInquiry({ notes: "old" });
    await makePerson({ inquiryId: inquiry.id });
    await expectMobileErrorAsync(
      () => patchInquiryForMobile(inquiry.id, { notes: "new" }),
      409,
      "notes_locked"
    );
    // Status stays editable.
    const ok = await patchInquiryForMobile(inquiry.id, { status: "booked" });
    expect(ok.status).toBe(200);
  });

  it("parse rejects both-fields and neither-field bodies", () => {
    expect(() => parsePatchInquiry({ status: "new", notes: "x" })).toThrow(MobileApiError);
    expect(() => parsePatchInquiry({})).toThrow(MobileApiError);
    expect(() => parsePatchInquiry({ status: "bogus" })).toThrow(MobileApiError);
  });

  it("idempotency replay no-ops the second execution", async () => {
    const inquiry = await makeInquiry();
    const key = `00000000-0000-4000-8000-${Math.random().toString(16).slice(2, 14).padEnd(12, "0")}`;
    idemKeys.push(key);
    const args = {
      key,
      endpoint: `PATCH /api/m/inquiries/${inquiry.id}`,
      userId: 2,
      body: { status: "contacted" as const },
      execute: () => patchInquiryForMobile(inquiry.id, { status: "contacted" }),
    };
    const first = await withIdempotencyAsync(args);
    expect(first.replayed).toBe(false);
    const rowsAfterFirst = await db.select().from(clients).where(eq(clients.id, inquiry.id));
    const second = await withIdempotencyAsync(args);
    expect(second.replayed).toBe(true);
    const rowsAfterSecond = await db.select().from(clients).where(eq(clients.id, inquiry.id));
    expect(rowsAfterSecond[0].updatedAt).toBe(rowsAfterFirst[0].updatedAt);
  });
});

describe("people", () => {
  it("list searches name and email, relative to fixtures", async () => {
    const person = await makePerson();
    const byName = await listPeopleForMobile({ q: person.canonicalName! });
    expect(byName.items.some((i) => i.id === person.id)).toBe(true);
    const byEmail = await listPeopleForMobile({ q: person.email });
    expect(byEmail.items.some((i) => i.id === person.id)).toBe(true);
    const wild = await listPeopleForMobile({ q: "%" });
    expect(wild.items.length).toBe(0);
  });

  it("detail groups global notes first, trip notes by portal", async () => {
    const person = await makePerson();
    await createPersonNoteForMobile(person.id, { content: "general one", portalId: null });
    const detail = await getPersonDetailForMobile(person.id);
    expect(detail.notes.global.length).toBe(1);
    expect(detail.notes.global[0].content).toBe("general one");
    expect(detail.notes.byTrip.length).toBe(0);
    expect(detail.trips.length).toBe(0);
  });

  it("note ownership: person B cannot touch person A's note", async () => {
    const a = await makePerson();
    const b = await makePerson();
    const created = await createPersonNoteForMobile(a.id, {
      content: "a's note",
      portalId: null,
    });
    const noteId = (created.payload as { note: { id: number } }).note.id;
    await expectMobileErrorAsync(
      () => updatePersonNoteForMobile(b.id, noteId, { content: "hijacked" }),
      404
    );
    await expectMobileErrorAsync(() => deletePersonNoteForMobile(b.id, noteId), 404);
    const detail = await getPersonDetailForMobile(a.id);
    expect(detail.notes.global[0].content).toBe("a's note");
  });

  it("note edit and delete round-trip", async () => {
    const person = await makePerson();
    const created = await createPersonNoteForMobile(person.id, {
      content: "first draft",
      portalId: null,
    });
    const noteId = (created.payload as { note: { id: number } }).note.id;
    await updatePersonNoteForMobile(person.id, noteId, { content: "revised" });
    let detail = await getPersonDetailForMobile(person.id);
    expect(detail.notes.global[0].content).toBe("revised");
    await deletePersonNoteForMobile(person.id, noteId);
    detail = await getPersonDetailForMobile(person.id);
    expect(detail.notes.global.length).toBe(0);
    // Second delete 404s (already gone).
    await expectMobileErrorAsync(() => deletePersonNoteForMobile(person.id, noteId), 404);
  });

  it("notes on a deleted person 404", async () => {
    const person = await makePerson({ deletedAt: "2026-01-01T00:00:00.000Z" });
    await expectMobileErrorAsync(() => getPersonDetailForMobile(person.id), 404);
    await expectMobileErrorAsync(
      () => createPersonNoteForMobile(person.id, { content: "x", portalId: null }),
      404
    );
  });

  it("trip history renders gone portals as non-existent", async () => {
    const person = await makePerson();
    await db.insert(personTripHistory).values({
      personId: person.id,
      portalId: null,
      tripTitle: "Old trip",
    });
    const detail = await getPersonDetailForMobile(person.id);
    expect(detail.trips.length).toBe(1);
    expect(detail.trips[0].portalExists).toBe(false);
  });
});

describe("service worker", () => {
  it("never caches /api/m responses", () => {
    const sw = readFileSync(path.join(process.cwd(), "public/sw.js"), "utf8");
    expect(sw).toContain('pathname.startsWith("/api/m/")');
  });
});
