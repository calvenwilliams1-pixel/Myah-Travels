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
import {
  archivePortal,
  createPortal,
  createPortalNotice,
  getPortalNotices,
  restorePortal,
  softDeletePortal,
} from "@/lib/portal";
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
  it("accepts isGlobalAnnouncement on create and patch (slice C)", () => {
    expect(
      parseCreateNotice({ title: "Hi", content: "There", isGlobalAnnouncement: true })
        .isGlobalAnnouncement
    ).toBe(true);
    expect(parsePatchNotice({ isGlobalAnnouncement: false }).isGlobalAnnouncement).toBe(false);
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

describe("global announcements (slice C)", () => {
  it("stores the flag and shows on other portals only with includeGlobal", async () => {
    const home = await makePortal();
    const other = await makePortal();
    const res = tx((t) =>
      createNoticeComposite(
        t,
        home.id,
        parseCreateNotice({
          title: `Global ${uniq()}`,
          content: "For everyone",
          isGlobalAnnouncement: true,
        }),
        []
      )
    );
    const notice = (res.payload as { notice: { id: number; isGlobalAnnouncement: boolean } }).notice;
    expect(notice.isGlobalAnnouncement).toBe(true);

    // Default read (managers): only the home portal sees it.
    expect((await getPortalNotices(home.id)).map((n) => n.id)).toContain(notice.id);
    expect((await getPortalNotices(other.id)).map((n) => n.id)).not.toContain(notice.id);
    // Wall read: every portal sees it.
    expect(
      (await getPortalNotices(other.id, { includeGlobal: true })).map((n) => n.id)
    ).toContain(notice.id);
  });

  it("withholds a global announcement once its home portal is soft-deleted (pass1-itinerary R7)", async () => {
    const home = await makePortal();
    const other = await makePortal();
    const res = tx((t) =>
      createNoticeComposite(
        t,
        home.id,
        parseCreateNotice({
          title: `Doomed global ${uniq()}`,
          content: "For everyone",
          isGlobalAnnouncement: true,
        }),
        []
      )
    );
    const noticeId = (res.payload as { notice: { id: number } }).notice.id;
    // Live home portal: shows on the other wall.
    expect(
      (await getPortalNotices(other.id, { includeGlobal: true })).map((n) => n.id)
    ).toContain(noticeId);

    await softDeletePortal(home.id);
    // Soft-deleted home portal: withdrawn from every other wall.
    expect(
      (await getPortalNotices(other.id, { includeGlobal: true })).map((n) => n.id)
    ).not.toContain(noticeId);

    // Restoring the portal brings it back (read-time filter, row intact).
    await restorePortal(home.id);
    expect(
      (await getPortalNotices(other.id, { includeGlobal: true })).map((n) => n.id)
    ).toContain(noticeId);
  });

  it("keeps a global announcement from an archived (not deleted) portal (R7 decision)", async () => {
    const home = await makePortal();
    const other = await makePortal();
    const res = tx((t) =>
      createNoticeComposite(
        t,
        home.id,
        parseCreateNotice({
          title: `Archived global ${uniq()}`,
          content: "For everyone",
          isGlobalAnnouncement: true,
        }),
        []
      )
    );
    const noticeId = (res.payload as { notice: { id: number } }).notice.id;
    await archivePortal(home.id);
    // Archive is a reversible pause — announcements stay up.
    expect(
      (await getPortalNotices(other.id, { includeGlobal: true })).map((n) => n.id)
    ).toContain(noticeId);
  });

  it("per-portal notices are unaffected by the global home-portal filter (R7)", async () => {
    const home = await makePortal();
    const other = await makePortal();
    const localRes = tx((t) =>
      createNoticeComposite(
        t,
        other.id,
        parseCreateNotice({ title: `Other local ${uniq()}`, content: "just here" }),
        []
      )
    );
    const localId = (localRes.payload as { notice: { id: number } }).notice.id;
    const globalRes = tx((t) =>
      createNoticeComposite(
        t,
        home.id,
        parseCreateNotice({
          title: `Home global ${uniq()}`,
          content: "For everyone",
          isGlobalAnnouncement: true,
        }),
        []
      )
    );
    const globalId = (globalRes.payload as { notice: { id: number } }).notice.id;
    await softDeletePortal(home.id);
    const wallIds = (await getPortalNotices(other.id, { includeGlobal: true })).map((n) => n.id);
    expect(wallIds).toContain(localId); // other's own notice still shows
    expect(wallIds).not.toContain(globalId); // deleted home's global withdrawn
    // Home's own wall read is unchanged (a deleted portal's wall is unreachable anyway).
    expect((await getPortalNotices(home.id)).map((n) => n.id)).toContain(globalId);
    expect(
      (await getPortalNotices(home.id, { includeGlobal: true })).map((n) => n.id)
    ).toContain(globalId);
  });

  it("expired and soft-deleted global notices stay filtered (R7)", async () => {
    const home = await makePortal();
    const other = await makePortal();
    const past = new Date(Date.now() - 60_000).toISOString();
    const [expired] = await db
      .insert(portalNotices)
      .values({
        portalId: home.id,
        title: `Expired global ${uniq()}`,
        content: "gone",
        isGlobalAnnouncement: true,
        expiresAt: past,
      })
      .returning();
    const [deleted] = await db
      .insert(portalNotices)
      .values({
        portalId: home.id,
        title: `Deleted global ${uniq()}`,
        content: "gone",
        isGlobalAnnouncement: true,
        deletedAt: new Date().toISOString(),
      })
      .returning();
    const wallIds = (await getPortalNotices(other.id, { includeGlobal: true })).map((n) => n.id);
    expect(wallIds).not.toContain(expired.id);
    expect(wallIds).not.toContain(deleted.id);
    // Manager read (includeExpired, no globals): expired own notice still listed, deleted never.
    const managerIds = (await getPortalNotices(home.id, { includeExpired: true })).map((n) => n.id);
    expect(managerIds).toContain(expired.id);
    expect(managerIds).not.toContain(deleted.id);
  });

  it("patch can turn a notice global and back", async () => {
    const portal = await makePortal();
    const res = tx((t) =>
      createNoticeComposite(
        t,
        portal.id,
        parseCreateNotice({ title: `Local ${uniq()}`, content: "x" }),
        []
      )
    );
    const noticeId = (res.payload as { notice: { id: number } }).notice.id;
    const on = tx((t) =>
      patchNoticeComposite(t, portal.id, noticeId, parsePatchNotice({ isGlobalAnnouncement: true }))
    );
    expect((on.payload as { notice: { isGlobalAnnouncement: boolean } }).notice.isGlobalAnnouncement).toBe(true);
    const off = tx((t) =>
      patchNoticeComposite(t, portal.id, noticeId, parsePatchNotice({ isGlobalAnnouncement: false }))
    );
    expect((off.payload as { notice: { isGlobalAnnouncement: boolean } }).notice.isGlobalAnnouncement).toBe(false);
  });

  it("global email prep dedupes by email, skips opt-outs and paused members", async () => {
    const a = await makePortal();
    const b = await makePortal();
    const sharedEmail = `${uniq()}@example.test`;
    const [person] = await db.insert(people).values({ email: sharedEmail, canonicalName: "Shared" }).returning();
    peopleIds.push(person.id);
    await db.insert(portalMembers).values({ portalId: a.id, email: sharedEmail, name: "Shared", personId: person.id });
    await db.insert(portalMembers).values({ portalId: b.id, email: sharedEmail, name: "Shared", personId: person.id });
    const optedOut = await makeMember(a.id, "Opted Out");
    await db.update(portalMembers).set({ optOutGlobalAnnouncement: true }).where(eq(portalMembers.id, optedOut.id));
    const paused = await makeMember(b.id, "Paused", "banned");

    const emails = await prepareNoticeEmails(
      a.id,
      parseCreateNotice({
        title: `Blast ${uniq()}`,
        content: "hello all",
        emailTravellers: true,
        isGlobalAnnouncement: true,
      })
    );
    const mine = emails.filter((e) => e.toEmail === sharedEmail);
    expect(mine).toHaveLength(1);
    expect(emails.map((e) => e.toEmail)).not.toContain(optedOut.email);
    expect(emails.map((e) => e.toEmail)).not.toContain(paused.email);
  });

  it("global email stays off unless emailTravellers or urgent is set", async () => {
    const portal = await makePortal();
    await makeMember(portal.id, "Quiet");
    const emails = await prepareNoticeEmails(
      portal.id,
      parseCreateNotice({ title: `Quiet global ${uniq()}`, content: "x", isGlobalAnnouncement: true })
    );
    expect(emails).toHaveLength(0);
  });

  it("list reports a global member count", async () => {
    const portal = await makePortal();
    await makeMember(portal.id, "Counted");
    const { globalMemberCount } = await listNoticesForMobile(portal.id);
    expect(globalMemberCount).toBeGreaterThanOrEqual(1);
  });
});
