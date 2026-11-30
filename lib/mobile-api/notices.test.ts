// Mobile wall notices tests (2026-11-30).
// Runs against the clone's real site.db like the other mobile-api
// suites; fixture cleanup deletes children first (no FK cascades).

import { describe, it, expect, afterAll } from "vitest";
import { eq, inArray, like } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  emailQueue,
  idempotencyKeys,
  people,
  portalMembers,
  portalNotices,
  portals,
} from "@/drizzle/schema";
import { createPortal, createPortalNotice, getPortalNotices } from "@/lib/portal";
import { MobileApiError, withIdempotency } from "./index";
import {
  createNoticeComposite,
  deleteNoticeComposite,
  listNoticesForMobile,
  parseCreateNotice,
  parsePatchNotice,
  patchNoticeComposite,
  prepareNoticeEmails,
  restoreNoticeComposite,
} from "./notices";

const portalIds: number[] = [];
const peopleIds: number[] = [];
const idemKeys: string[] = [];
const uniq = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

function tx<T>(fn: (tx: any) => T): T {
  return db.transaction(fn, { behavior: "immediate" });
}

async function makePortal() {
  const [portal] = await createPortal({ name: `Notices test ${uniq()}` });
  portalIds.push(portal.id);
  return portal;
}

async function makeMember(portalId: number, name: string, status = "active") {
  const email = `${uniq()}@example.test`;
  const [person] = await db.insert(people).values({ email, canonicalName: name }).returning();
  peopleIds.push(person.id);
  const [member] = await db
    .insert(portalMembers)
    .values({ portalId, email, name, personId: person.id, status })
    .returning();
  return member;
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

async function queuedForNotice(noticeId: number) {
  return db
    .select()
    .from(emailQueue)
    .where(like(emailQueue.dedupeKey, `portal-notice:${noticeId}:%`));
}

afterAll(async () => {
  for (const id of portalIds) {
    const notices = await db
      .select({ id: portalNotices.id })
      .from(portalNotices)
      .where(eq(portalNotices.portalId, id));
    for (const n of notices) {
      await db.delete(emailQueue).where(like(emailQueue.dedupeKey, `portal-notice:${n.id}:%`));
    }
    await db.delete(portalNotices).where(eq(portalNotices.portalId, id));
    await db.delete(portalMembers).where(eq(portalMembers.portalId, id));
  }
  if (portalIds.length > 0) {
    await db.delete(portals).where(inArray(portals.id, portalIds));
  }
  if (peopleIds.length > 0) {
    await db.delete(people).where(inArray(people.id, peopleIds));
  }
  if (idemKeys.length > 0) {
    await db.delete(idempotencyKeys).where(inArray(idempotencyKeys.key, idemKeys));
  }
});

describe("notice schemas", () => {
  it("rejects isGlobalAnnouncement outright (unreachable from the phone)", () => {
    expectMobileError(
      () => parseCreateNotice({ title: "Hi", content: "There", isGlobalAnnouncement: true }),
      400,
      "unknown_field"
    );
  });

  it("rejects unknown keys and empty patches", () => {
    expectMobileError(() => parsePatchNotice({ emailTravellers: true }), 400, "unknown_field");
    expectMobileError(() => parsePatchNotice({}), 422, "validation_failed");
  });

  it("rejects a non-ISO expiresAt; accepts null to clear", () => {
    expectMobileError(
      () => parseCreateNotice({ title: "Hi", content: "There", expiresAt: "next week" }),
      422,
      "validation_failed"
    );
    expect(parsePatchNotice({ expiresAt: null }).expiresAt).toBeNull();
    expect(parseCreateNotice({ title: "Hi", content: "There", isUrgent: true }).isUrgent).toBe(true);
  });
});

describe("notice create", () => {
  it("posts to the wall only by default — no email queued", async () => {
    const portal = await makePortal();
    await makeMember(portal.id, "Traveller One");
    const input = parseCreateNotice({ title: `Hello ${uniq()}`, content: "See you soon" });
    const emails = await prepareNoticeEmails(portal.id, input);
    expect(emails).toHaveLength(0);
    const res = tx((t) => createNoticeComposite(t, portal.id, input, emails));
    const payload = res.payload as { notice: { id: number }; emailsQueued: number };
    expect(res.status).toBe(201);
    expect(payload.emailsQueued).toBe(0);
    expect(await queuedForNotice(payload.notice.id)).toHaveLength(0);
    const listed = await listNoticesForMobile(portal.id);
    expect(listed.notices.map((n) => n.id)).toContain(payload.notice.id);
    expect(listed.memberCount).toBe(1);
  });

  it("email opt-in queues one mail per ACTIVE member with dedupe keys", async () => {
    const portal = await makePortal();
    const active = await makeMember(portal.id, "Active One");
    await makeMember(portal.id, "Banned One", "banned");
    const input = parseCreateNotice({
      title: `Change ${uniq()}`,
      content: "Meeting point moved",
      emailTravellers: true,
    });
    const emails = await prepareNoticeEmails(portal.id, input);
    expect(emails.map((e) => e.memberId)).toEqual([active.id]);
    const res = tx((t) => createNoticeComposite(t, portal.id, input, emails));
    const payload = res.payload as { notice: { id: number }; emailsQueued: number };
    expect(payload.emailsQueued).toBe(1);
    const queued = await queuedForNotice(payload.notice.id);
    expect(queued).toHaveLength(1);
    expect(queued[0].dedupeKey).toBe(`portal-notice:${payload.notice.id}:member:${active.id}`);
    expect(queued[0].toEmail).toBe(active.email);
  });

  it("a retried post replays instead of double-emailing (idempotency + dedupe)", async () => {
    const portal = await makePortal();
    await makeMember(portal.id, "Retry One");
    const key = crypto.randomUUID();
    idemKeys.push(key);
    const input = parseCreateNotice({
      title: `Retry ${uniq()}`,
      content: "Once only",
      emailTravellers: true,
    });
    const emails = await prepareNoticeEmails(portal.id, input);
    const run = () =>
      withIdempotency({
        key,
        endpoint: `POST /api/m/portals/${portal.id}/notices`,
        userId: 2,
        body: input,
        execute: (t) => createNoticeComposite(t, portal.id, input, emails),
      });
    const first = run();
    const second = run();
    const noticeId = (first.payload as { notice: { id: number } }).notice.id;
    expect((second.payload as { notice: { id: number } }).notice.id).toBe(noticeId);
    expect(second.replayed).toBe(true);
    expect(await queuedForNotice(noticeId)).toHaveLength(1);
  });

  it("the dedupe key itself blocks a second queue insert for the same member", async () => {
    const portal = await makePortal();
    const member = await makeMember(portal.id, "Dedupe One");
    const input = parseCreateNotice({ title: `Dedupe ${uniq()}`, content: "x" });
    const res = tx((t) => createNoticeComposite(t, portal.id, input, []));
    const noticeId = (res.payload as { notice: { id: number } }).notice.id;
    const dedupeKey = `portal-notice:${noticeId}:member:${member.id}`;
    const insert = () =>
      db
        .insert(emailQueue)
        .values({ toEmail: member.email, subject: "s", body: "b", dedupeKey })
        .onConflictDoNothing({ target: emailQueue.dedupeKey })
        .returning({ id: emailQueue.id });
    expect(await insert()).toHaveLength(1);
    expect(await insert()).toHaveLength(0);
    expect(await queuedForNotice(noticeId)).toHaveLength(1);
  });
});

describe("notice patch/delete/restore", () => {
  it("edits never re-email, even after an emailed post", async () => {
    const portal = await makePortal();
    await makeMember(portal.id, "Edit One");
    const input = parseCreateNotice({
      title: `Edit me ${uniq()}`,
      content: "v1",
      emailTravellers: true,
    });
    const emails = await prepareNoticeEmails(portal.id, input);
    const res = tx((t) => createNoticeComposite(t, portal.id, input, emails));
    const noticeId = (res.payload as { notice: { id: number } }).notice.id;
    expect(await queuedForNotice(noticeId)).toHaveLength(1);
    const patch = parsePatchNotice({ content: "v2", isPinned: true });
    const patched = tx((t) => patchNoticeComposite(t, portal.id, noticeId, patch));
    const notice = (patched.payload as { notice: { content: string; isPinned: boolean } }).notice;
    expect(notice.content).toBe("v2");
    expect(notice.isPinned).toBe(true);
    expect(await queuedForNotice(noticeId)).toHaveLength(1);
  });

  it("IDOR: a notice from another portal reads as missing", async () => {
    const a = await makePortal();
    const b = await makePortal();
    const input = parseCreateNotice({ title: `IDOR ${uniq()}`, content: "x" });
    const res = tx((t) => createNoticeComposite(t, a.id, input, []));
    const noticeId = (res.payload as { notice: { id: number } }).notice.id;
    expectMobileError(
      () => tx((t) => patchNoticeComposite(t, b.id, noticeId, parsePatchNotice({ title: "nope" }))),
      404,
      "notice_not_found"
    );
    expectMobileError(() => tx((t) => deleteNoticeComposite(t, b.id, noticeId)), 404);
    expectMobileError(() => tx((t) => restoreNoticeComposite(t, b.id, noticeId)), 404);
  });

  it("delete hides it from the wall; restore brings it back", async () => {
    const portal = await makePortal();
    const input = parseCreateNotice({ title: `Gone ${uniq()}`, content: "x" });
    const res = tx((t) => createNoticeComposite(t, portal.id, input, []));
    const noticeId = (res.payload as { notice: { id: number } }).notice.id;
    tx((t) => deleteNoticeComposite(t, portal.id, noticeId));
    expect((await getPortalNotices(portal.id)).map((n) => n.id)).not.toContain(noticeId);
    const restored = tx((t) => restoreNoticeComposite(t, portal.id, noticeId));
    expect((restored.payload as { restored: boolean }).restored).toBe(true);
    expect((await getPortalNotices(portal.id)).map((n) => n.id)).toContain(noticeId);
  });

  it("wall order is pinned first, then newest", async () => {
    const portal = await makePortal();
    const mk = (title: string, isPinned = false) =>
      tx((t) =>
        createNoticeComposite(
          t,
          portal.id,
          parseCreateNotice({ title, content: "x", isPinned }),
          []
        )
      );
    const first = mk(`old ${uniq()}`);
    const pinned = mk(`pinned ${uniq()}`, true);
    const newest = mk(`new ${uniq()}`);
    const ids = (await getPortalNotices(portal.id)).map((n) => n.id);
    const idOf = (r: { payload: unknown }) => (r.payload as { notice: { id: number } }).notice.id;
    expect(ids).toEqual([idOf(pinned), idOf(newest), idOf(first)]);
  });
});

describe("notice expiry + urgent (0044)", () => {
  const past = () => new Date(Date.now() - 60_000).toISOString();
  const future = () => new Date(Date.now() + 7 * 24 * 3600_000).toISOString();

  it("an expired notice leaves the wall but stays in the manager list", async () => {
    const portal = await makePortal();
    const input = parseCreateNotice({
      title: `Expired ${uniq()}`,
      content: "x",
      expiresAt: past(),
    });
    const res = tx((t) => createNoticeComposite(t, portal.id, input, []));
    const noticeId = (res.payload as { notice: { id: number } }).notice.id;
    // Wall + previews (default read): gone.
    expect((await getPortalNotices(portal.id)).map((n) => n.id)).not.toContain(noticeId);
    // Manager: still listed, flagged expired.
    const listed = await listNoticesForMobile(portal.id);
    const mine = listed.notices.find((n) => n.id === noticeId);
    expect(mine?.isExpired).toBe(true);
    expect(mine?.expiresAt).toBeTruthy();
  });

  it("a future expiry keeps the notice on the wall; clearing it restores Never", async () => {
    const portal = await makePortal();
    const input = parseCreateNotice({
      title: `Timed ${uniq()}`,
      content: "x",
      expiresAt: future(),
    });
    const res = tx((t) => createNoticeComposite(t, portal.id, input, []));
    const noticeId = (res.payload as { notice: { id: number } }).notice.id;
    expect((await getPortalNotices(portal.id)).map((n) => n.id)).toContain(noticeId);
    // Expire it via patch, then clear back to Never.
    tx((t) => patchNoticeComposite(t, portal.id, noticeId, parsePatchNotice({ expiresAt: past() })));
    expect((await getPortalNotices(portal.id)).map((n) => n.id)).not.toContain(noticeId);
    const cleared = tx((t) =>
      patchNoticeComposite(t, portal.id, noticeId, parsePatchNotice({ expiresAt: null }))
    );
    expect((cleared.payload as { notice: { expiresAt: unknown } }).notice.expiresAt).toBeNull();
    expect((await getPortalNotices(portal.id)).map((n) => n.id)).toContain(noticeId);
  });

  it("urgent implies email with attention copy, even without the email toggle", async () => {
    const portal = await makePortal();
    const active = await makeMember(portal.id, "Urgent One");
    await makeMember(portal.id, "Urgent Banned", "banned");
    const input = parseCreateNotice({
      title: `Urgent ${uniq()}`,
      content: "Flight changed",
      isUrgent: true,
    });
    const emails = await prepareNoticeEmails(portal.id, input);
    expect(emails.map((e) => e.memberId)).toEqual([active.id]);
    expect(emails[0].subject).toContain("Important");
    expect(emails[0].body).toContain("#notices");
    const res = tx((t) => createNoticeComposite(t, portal.id, input, emails));
    const payload = res.payload as {
      notice: { id: number; isUrgent: boolean };
      emailsQueued: number;
    };
    expect(payload.notice.isUrgent).toBe(true);
    expect(payload.emailsQueued).toBe(1);
    // Toggling urgent off in an edit never re-emails.
    tx((t) => patchNoticeComposite(t, portal.id, payload.notice.id, parsePatchNotice({ isUrgent: false })));
    expect(await queuedForNotice(payload.notice.id)).toHaveLength(1);
    const listed = await listNoticesForMobile(portal.id);
    expect(listed.notices.find((n) => n.id === payload.notice.id)?.isUrgent).toBe(false);
  });

  it("lib createPortalNotice stores expiry/urgent and mails with urgent copy", async () => {
    const portal = await makePortal();
    await makeMember(portal.id, "Lib Urgent");
    const loud = await createPortalNotice(
      portal.id,
      { title: `Lib urgent ${uniq()}`, content: "x", isUrgent: true, expiresAt: future() },
      { emailTravellers: true }
    );
    expect(loud.notice.isUrgent).toBe(true);
    expect(loud.notice.expiresAt).toBeTruthy();
    const queued = await queuedForNotice(loud.notice.id);
    expect(queued).toHaveLength(1);
    expect(queued[0].subject).toContain("Important");
  });
});

describe("lib createPortalNotice (desktop path)", () => {
  it("defaults to no email; opt-in emails active members only", async () => {
    const portal = await makePortal();
    await makeMember(portal.id, "Lib Active");
    await makeMember(portal.id, "Lib Banned", "banned");
    const quiet = await createPortalNotice(portal.id, { title: `Quiet ${uniq()}`, content: "x" });
    expect(quiet.emailsQueued).toBe(0);
    expect(await queuedForNotice(quiet.notice.id)).toHaveLength(0);
    const loud = await createPortalNotice(
      portal.id,
      { title: `Loud ${uniq()}`, content: "x" },
      { emailTravellers: true }
    );
    expect(loud.emailsQueued).toBe(1);
    expect(await queuedForNotice(loud.notice.id)).toHaveLength(1);
  });
});
