import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db";
import { idempotencyKeys, portalMembers } from "@/drizzle/schema";
import { MobileApiError, hashBody } from "./index";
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
 * these use an async idempotency wrapper: replay the stored result
 * for a repeated key; concurrent duplicates are made safe by the
 * domain rules themselves (unique portal+email, 60s send cooldown).
 */

export async function withIdempotencyAsync(args: {
  key: string;
  endpoint: string;
  userId: number;
  body: unknown;
  execute: () => Promise<{ status: number; payload: unknown }>;
}): Promise<{ status: number; payload: unknown; replayed: boolean }> {
  const requestHash = hashBody(args.body);
  const existing = await db
    .select()
    .from(idempotencyKeys)
    .where(
      and(
        eq(idempotencyKeys.key, args.key),
        eq(idempotencyKeys.endpoint, args.endpoint),
        eq(idempotencyKeys.userId, args.userId)
      )
    )
    .limit(1);
  if (existing.length > 0) {
    if (existing[0].requestHash !== requestHash) {
      throw new MobileApiError(
        409,
        "idempotency_conflict",
        "Something went wrong saving. Please try again."
      );
    }
    return {
      status: existing[0].status ?? 200,
      payload: existing[0].responseJson ? JSON.parse(existing[0].responseJson) : null,
      replayed: true,
    };
  }
  const result = await args.execute();
  if (result.status >= 200 && result.status < 300) {
    await db
      .insert(idempotencyKeys)
      .values({
        key: args.key,
        endpoint: args.endpoint,
        requestHash,
        userId: args.userId,
        responseJson: JSON.stringify(result.payload),
        status: result.status,
      })
      .onConflictDoNothing();
  }
  return { ...result, replayed: false };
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
  if (paused) await banMember(memberId);
  else await unbanMember(memberId);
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
    },
  };
}
