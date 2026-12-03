import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db";
import { portalMembers } from "@/drizzle/schema";
import { MobileApiError, hashBody } from "./index";
import { withIdempotencyClaim } from "./idempotency-claim";
import {
  MAGIC_LINK_RESEND_COOLDOWN_SECONDS,
  addPortalMember,
  banMember,
  getMemberLinkInfo,
  getPortalById,
  getPortalMembers,
  removePortalMember,
  sendMagicLinkToMember,
  unbanMember,
} from "@/lib/portal";

/**
 * People composites for /api/m (mobile full pass slice 2). The
 * underlying domain functions are async (email queueing etc.), so
 * these use an async idempotency wrapper.
 *
 * Risky fix #12 (2026-12-02, bug-hunt pass4-jobs R3): this wrapper
 * used to SELECT the key, await execute(), then INSERT the key
 * with onConflictDoNothing — two concurrent same-key requests
 * both passed the check and both executed (duplicate person notes
 * when a double-tap / second tab raced the PersonDetail outbox
 * flush). It now delegates to the claim-first helper from fix #11
 * (lib/mobile-api/idempotency-claim.ts): exactly one winner
 * executes, a loser that finds the winner still running gets a
 * retryable 503 and its retry replays the stored result. The
 * PersonDetail outbox keeps a note queued on 503 (only 422 drops),
 * so a losing flush loses nothing. Response shapes, the replayed
 * flag, 409 on body mismatch, and only-2xx-stored semantics are
 * unchanged; the helper also runs the opportunistic 7-day purge
 * the sync wrapper does, so this path no longer depends on sync
 * writes to clean up old keys.
 */

export async function withIdempotencyAsync(args: {
  key: string;
  endpoint: string;
  userId: number;
  body: unknown;
  execute: () => Promise<{ status: number; payload: unknown }>;
}): Promise<{ status: number; payload: unknown; replayed: boolean }> {
  return withIdempotencyClaim({
    key: args.key,
    endpoint: args.endpoint,
    userId: args.userId,
    requestHash: hashBody(args.body),
    execute: args.execute,
  });
}

export const addMemberSchema = z
  .object({
    name: z.string().trim().max(120, "Keep the name under 120 characters.").optional(),
    email: z
      .string()
      .trim()
      .toLowerCase()
      .email("That email doesn't look right.")
      .max(200),
    sendInvite: z.boolean().optional(),
  })
  .strict();

export type AddMemberInput = z.infer<typeof addMemberSchema>;

export function parseAddMember(body: unknown): AddMemberInput {
  const parsed = addMemberSchema.safeParse(body);
  if (!parsed.success) {
    const fields: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? "body");
      if (!fields[key]) fields[key] = issue.message;
    }
    throw new MobileApiError(
      422,
      "validation_failed",
      Object.values(fields)[0] ?? "Please check what you entered.",
      fields
    );
  }
  return parsed.data;
}

export async function addMemberComposite(
  portalId: number,
  input: AddMemberInput
): Promise<{ status: number; payload: unknown }> {
  const portal = await getPortalById(portalId);
  if (!portal) {
    throw new MobileApiError(404, "portal_not_found", "This trip could not be found.");
  }
  const members = await getPortalMembers(portalId);
  const dupe = members.find((m) => m.email === input.email);
  if (dupe) {
    throw new MobileApiError(
      409,
      "already_member",
      `${dupe.name || input.email} is already on this trip.`
    );
  }
  const [member] = await addPortalMember(portalId, input.email, input.name);
  let invite: { status: string; retryAfterSeconds?: number } | null = null;
  if (input.sendInvite) {
    invite = await sendToMember(portalId, member.id);
  }
  return {
    status: 201,
    payload: {
      member: {
        id: member.id,
        name: member.name,
        email: member.email,
        status: member.status,
      },
      invite,
    },
  };
}

export async function sendToMember(
  portalId: number,
  memberId: number
): Promise<{ status: string; retryAfterSeconds?: number }> {
  const result = await sendMagicLinkToMember(portalId, memberId);
  if (result.status === "sent") return { status: "sent" };
  if (result.status === "cooldown") {
    return {
      status: "cooldown",
      retryAfterSeconds: Math.max(
        1,
        MAGIC_LINK_RESEND_COOLDOWN_SECONDS - result.secondsAgo
      ),
    };
  }
  if (result.status === "suppressed") return { status: "suppressed" };
  return { status: "failed" };
}

export async function sendMemberComposite(
  portalId: number,
  memberId: number
): Promise<{ status: number; payload: unknown }> {
  const portal = await getPortalById(portalId);
  if (!portal) {
    throw new MobileApiError(404, "portal_not_found", "This trip could not be found.");
  }
  const members = await getPortalMembers(portalId);
  const member = members.find((m) => m.id === memberId);
  if (!member) {
    throw new MobileApiError(404, "member_not_found", "That traveller could not be found.");
  }
  if (member.status !== "active") {
    throw new MobileApiError(
      409,
      "member_paused",
      "Their access is paused. Resume it before sending a link."
    );
  }
  const invite = await sendToMember(portalId, memberId);
  const info = (await getMemberLinkInfo(portalId)).get(memberId);
  return {
    status: invite.status === "failed" ? 502 : 200,
    payload: {
      invite,
      link: info
        ? { lastSentAt: info.lastSentAt, openedAt: info.openedAt, hasLink: info.hasLink }
        : { lastSentAt: null, openedAt: null, hasLink: false },
    },
  };
}

/** Remove a traveller from this trip (parity fix slice C). Same
 * semantics as the desktop Remove: soft-delete the member row,
 * delete their sessions, revoke unused links. They can be added
 * back later by email. */
export async function removeMemberComposite(
  portalId: number,
  memberId: number
): Promise<{ status: number; payload: unknown }> {
  const members = await getPortalMembers(portalId);
  const member = members.find((m) => m.id === memberId);
  if (!member) {
    throw new MobileApiError(404, "member_not_found", "That traveller could not be found.");
  }
  await removePortalMember(memberId);
  return { status: 200, payload: { removed: true, memberId } };
}

export async function setMemberPausedComposite(
  portalId: number,
  memberId: number,
  paused: boolean
): Promise<{ status: number; payload: unknown }> {
  const members = await getPortalMembers(portalId);
  const member = members.find((m) => m.id === memberId);
  if (!member) {
    throw new MobileApiError(404, "member_not_found", "That traveller could not be found.");
  }
  let invite: { status: string } | undefined;
  if (paused) await banMember(memberId);
  else {
    // unbanMember queues a fresh magic link itself (consensus B1);
    // surface its result so the phone UI can say whether the link
    // actually went out.
    const result = await unbanMember(memberId);
    invite = { status: result?.status ?? "failed" };
  }
  const after = await db
    .select()
    .from(portalMembers)
    .where(eq(portalMembers.id, memberId))
    .limit(1);
  return {
    status: 200,
    payload: {
      member: {
        id: memberId,
        name: after[0]?.name ?? member.name,
        email: after[0]?.email ?? member.email,
        status: after[0]?.status ?? (paused ? "banned" : "active"),
      },
      ...(invite ? { invite } : {}),
    },
  };
}
