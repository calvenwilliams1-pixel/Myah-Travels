import { describe, it, expect, afterAll } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { portalMagicLinks, portalMembers, portalSessions, portals } from "@/drizzle/schema";
import { createPortal, hashToken, validatePortalSession } from "@/lib/portal";
import { MobileApiError } from "./index";
import {
  addMemberComposite,
  parseAddMember,
  removeMemberComposite,
  sendMemberComposite,
  setMemberPausedComposite,
} from "./people";

const createdPortalIds: number[] = [];

afterAll(async () => {
  const { emailQueue } = await import("@/drizzle/schema/email-queue");
  await db.delete(emailQueue).where(eq(emailQueue.toEmail, "pause@example.com"));
  for (const id of createdPortalIds) {
    await db.delete(portalSessions).where(eq(portalSessions.portalId, id));
    await db.delete(portalMagicLinks).where(eq(portalMagicLinks.portalId, id));
    await db.delete(portalMembers).where(eq(portalMembers.portalId, id));
    await db.delete(portals).where(eq(portals.id, id));
  }
});

async function makePortal() {
  const [portal] = await createPortal({
    name: `People test ${Date.now()}-${Math.random()}`,
  });
  createdPortalIds.push(portal.id);
  return portal;
}

describe("people composites", () => {
  it("adds a traveller and refuses a duplicate email on the same trip", async () => {
    const portal = await makePortal();
    const res = await addMemberComposite(
      portal.id,
      parseAddMember({ name: "Maria", email: "Maria@Example.com" })
    );
    expect(res.status).toBe(201);
    const member = (res.payload as { member: { id: number; email: string } }).member;
    expect(member.email).toBe("maria@example.com");

    await expect(
      addMemberComposite(portal.id, parseAddMember({ email: "maria@example.com" }))
    ).rejects.toThrow(MobileApiError);
  });

  it("pauses and resumes access", async () => {
    const portal = await makePortal();
    const res = await addMemberComposite(
      portal.id,
      parseAddMember({ email: "pause@example.com" })
    );
    const memberId = (res.payload as { member: { id: number } }).member.id;

    // A live session, as if the traveller had already signed in.
    const sessionId = `pause-session-${memberId}`;
    await db.insert(portalSessions).values({
      id: hashToken(sessionId),
      portalId: portal.id,
      memberId,
      expiresAt: new Date(Date.now() + 86400000).toISOString(),
    });
    expect(await validatePortalSession(sessionId)).not.toBeNull();

    const paused = await setMemberPausedComposite(portal.id, memberId, true);
    expect((paused.payload as { member: { status: string } }).member.status).toBe("banned");
    expect(await validatePortalSession(sessionId)).toBeNull();

    // Sending to a paused traveller is refused before any email work.
    await expect(sendMemberComposite(portal.id, memberId)).rejects.toThrow(MobileApiError);

    const resumed = await setMemberPausedComposite(portal.id, memberId, false);
    expect((resumed.payload as { member: { status: string } }).member.status).toBe("active");
    // Resume behaves exactly like desktop unban (B1): the old cookie
    // stays dead and a fresh link is queued automatically.
    expect(await validatePortalSession(sessionId)).toBeNull();
    expect(
      (resumed.payload as { invite?: { status: string } }).invite?.status
    ).toBe("sent");
  });

  it("sends a link once, then reports cooldown with retryAfterSeconds", async () => {
    const portal = await makePortal();
    const res = await addMemberComposite(
      portal.id,
      parseAddMember({ email: "send@example.com" })
    );
    const memberId = (res.payload as { member: { id: number } }).member.id;

    const first = await sendMemberComposite(portal.id, memberId);
    expect(first.status).toBe(200);
    expect((first.payload as { invite: { status: string } }).invite.status).toBe("sent");

    const second = await sendMemberComposite(portal.id, memberId);
    const invite = (second.payload as { invite: { status: string; retryAfterSeconds?: number } }).invite;
    expect(invite.status).toBe("cooldown");
    expect(invite.retryAfterSeconds).toBeGreaterThan(0);
    expect(invite.retryAfterSeconds).toBeLessThanOrEqual(60);
  });

  it("404s for a missing portal", async () => {
    await expect(
      addMemberComposite(99999999, parseAddMember({ email: "x@example.com" }))
    ).rejects.toThrow(MobileApiError);
  });
});

describe("remove member (slice C)", () => {
  it("soft-deletes the member, cuts session access, revokes unused links", async () => {
    const portal = await makePortal();
    const res = await addMemberComposite(
      portal.id,
      parseAddMember({ name: "Gone Soon", email: `gone-${Date.now()}@example.com` })
    );
    const memberId = (res.payload as { member: { id: number } }).member.id;
    const { hashToken } = await import("@/lib/portal");
    await db.insert(portalSessions).values({
      id: hashToken(`raw-${memberId}`),
      portalId: portal.id,
      memberId,
      expiresAt: new Date(Date.now() + 86400000).toISOString(),
    });
    await db.insert(portalMagicLinks).values({
      portalId: portal.id,
      memberId,
      token: hashToken(`tok-${memberId}`),
      expiresAt: new Date(Date.now() + 86400000).toISOString(),
    });

    const out = await removeMemberComposite(portal.id, memberId);
    expect(out.status).toBe(200);

    const member = (await db.select().from(portalMembers).where(eq(portalMembers.id, memberId)))[0];
    expect(member.deletedAt).not.toBeNull();
    // Session rows are KEPT on removal (pwa R2) so the traveller's
    // device can learn it was removed and purge its offline cache —
    // but the cookie must stop working immediately.
    const sessions = await db.select().from(portalSessions).where(eq(portalSessions.memberId, memberId));
    expect(sessions).toHaveLength(1);
    const { validatePortalSession, getPortalSessionState } = await import("@/lib/portal");
    expect(await validatePortalSession(`raw-${memberId}`)).toBeNull();
    expect((await getPortalSessionState(`raw-${memberId}`, portal)).state).toBe("removed");
    const links = await db.select().from(portalMagicLinks).where(eq(portalMagicLinks.memberId, memberId));
    expect(links[0].revokedAt).not.toBeNull();

    // Gone from the portal's member list; removing again 404s.
    await expect(removeMemberComposite(portal.id, memberId)).rejects.toThrow(MobileApiError);
  });
});
