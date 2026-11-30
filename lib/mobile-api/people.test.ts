import { describe, it, expect, afterAll } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { portalMagicLinks, portalMembers, portals } from "@/drizzle/schema";
import { createPortal } from "@/lib/portal";
import { MobileApiError } from "./index";
import {
  addMemberComposite,
  parseAddMember,
  sendMemberComposite,
  setMemberPausedComposite,
} from "./people";

const createdPortalIds: number[] = [];

afterAll(async () => {
  for (const id of createdPortalIds) {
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

    const paused = await setMemberPausedComposite(portal.id, memberId, true);
    expect((paused.payload as { member: { status: string } }).member.status).toBe("banned");

    // Sending to a paused traveller is refused before any email work.
    await expect(sendMemberComposite(portal.id, memberId)).rejects.toThrow(MobileApiError);

    const resumed = await setMemberPausedComposite(portal.id, memberId, false);
    expect((resumed.payload as { member: { status: string } }).member.status).toBe("active");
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
