import { describe, it, expect, afterAll, vi } from "vitest";
import { eq } from "drizzle-orm";

// Force every email queue attempt to fail, so we can prove a failed
// send never strands a member: the fresh link is removed and any
// previous working link stays live.
vi.mock("@/lib/email", () => ({
  queueEmail: vi.fn(async () => null),
  queueBulkEmails: vi.fn(async () => []),
  isEmailSuppressed: vi.fn(async () => false),
}));

import { db } from "@/lib/db";
import { portals } from "@/drizzle/schema/portals";
import { portalMembers } from "@/drizzle/schema/portal-members";
import { portalMagicLinks } from "@/drizzle/schema/portal-magic-links";
import { portalSessions } from "@/drizzle/schema/portal-sessions";
import {
  createPortal,
  addPortalMember,
  generateMagicLink,
  validateMagicLink,
  sendMagicLinkToMember,
  getMemberLinkInfo,
} from "./index";

describe("failed magic link sends", () => {
  const portalIds: number[] = [];

  afterAll(async () => {
    for (const portalId of portalIds) {
      await db.delete(portalSessions).where(eq(portalSessions.portalId, portalId));
      await db.delete(portalMagicLinks).where(eq(portalMagicLinks.portalId, portalId));
      await db.delete(portalMembers).where(eq(portalMembers.portalId, portalId));
      await db.delete(portals).where(eq(portals.id, portalId));
    }
  });

  async function setupMember() {
    const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const [portal] = await createPortal({ name: `Fail Test ${stamp}` });
    portalIds.push(portal.id);
    const [member] = await addPortalMember(portal.id, `fail-${stamp}@example.com`);
    return { portal, member };
  }

  it("a failed first send leaves no link behind", async () => {
    const { portal, member } = await setupMember();
    const result = await sendMagicLinkToMember(portal.id, member.id);
    expect(result.status).toBe("failed");

    const links = await db.select().from(portalMagicLinks)
      .where(eq(portalMagicLinks.memberId, member.id));
    expect(links).toHaveLength(0);

    const info = await getMemberLinkInfo(portal.id);
    expect(info.get(member.id)).toBeUndefined();
  });

  it("a failed resend keeps the member's working link alive", async () => {
    const { portal, member } = await setupMember();
    const working = await generateMagicLink(portal.id, member.id);
    expect(working).toBeTruthy();

    // Backdate so the cooldown does not block the resend attempt.
    const past = new Date(Date.now() - 2 * 60 * 1000).toISOString();
    await db.update(portalMagicLinks)
      .set({ createdAt: past })
      .where(eq(portalMagicLinks.memberId, member.id));

    const result = await sendMagicLinkToMember(portal.id, member.id);
    expect(result.status).toBe("failed");

    // The old link still works: revocation happens only after a
    // successful queue accept.
    expect(await validateMagicLink(working!)).not.toBeNull();
    const links = await db.select().from(portalMagicLinks)
      .where(eq(portalMagicLinks.memberId, member.id));
    expect(links.filter((l) => !l.revokedAt)).toHaveLength(1);
  });
});
