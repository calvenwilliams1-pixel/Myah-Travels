// Mobile wall notices (/api/m/portals/[id]/notices, 2026-11-30).
//
// A notice is a short plain-text announcement on the client wall.
// Posting one does NOT email anyone unless the phone explicitly
// asks (emailTravellers) — the desktop-era createPortalNotice
// emailed every member on every post, which is exactly the surprise
// this surface must not repeat. Global announcements are
// unreachable from the phone API: isGlobalAnnouncement is forced
// false and the strict schema rejects the key outright.
//
// Same write discipline as the other mobile composites: routes wrap
// these in withIdempotency (one synchronous transaction). Email
// payloads are built BEFORE the transaction (async reads: members,
// email identity, suppression list) and queued inside it with
// per-notice dedupe keys (0043), so the notice row and its emails
// commit atomically and a retry can never double-email.

import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db";
import { emailQueue, portalNotices } from "@/drizzle/schema";
import { MobileApiError } from "./index";
import { assertPortalWritable, loadPortalTx, parseStrict } from "./portals";
import { getPortalById, getPortalMembers, getPortalNotices, isNoticeExpired } from "@/lib/portal";
import { isEmailSuppressed } from "@/lib/email";
import { loadEmailIdentity } from "@/lib/wording";
import { portalNoticeEmail } from "@/lib/email/templates";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type NoticeRow = typeof portalNotices.$inferSelect;

function nowIso(): string {
  return new Date().toISOString();
}

// ---------------------------------------------------------------------
// Payloads
// ---------------------------------------------------------------------

export interface MobileNotice {
  id: number;
  title: string;
  content: string;
  isPinned: boolean;
  createdAt: string;
  /** Auto-expire time (ISO) or null = stays on the wall. */
  expiresAt: string | null;
  /** Urgent flag: emailed on first post + Important badge. */
  isUrgent: boolean;
  /** True once expiresAt has passed — travellers no longer see it. */
  isExpired: boolean;
}

function noticePayload(row: NoticeRow): MobileNotice {
  return {
    id: row.id,
    title: row.title,
    content: row.content,
    isPinned: Boolean(row.isPinned),
    createdAt: row.createdAt ?? "",
    expiresAt: row.expiresAt ?? null,
    isUrgent: Boolean(row.isUrgent),
    isExpired: isNoticeExpired(row.expiresAt),
  };
}

export async function listNoticesForMobile(portalId: number): Promise<{
  notices: MobileNotice[];
  memberCount: number;
}> {
  const portal = await getPortalById(portalId);
  if (!portal || portal.deletedAt) {
    throw new MobileApiError(404, "portal_not_found", "That trip portal is gone.");
  }
  const [notices, members] = await Promise.all([
    // The manager still lists expired notices (marked as such) so
    // they can be edited or deleted; the wall never shows them.
    getPortalNotices(portalId, { includeExpired: true }),
    getPortalMembers(portalId),
  ]);
  return {
    notices: notices.map(noticePayload),
    // The "email travellers" toggle counts only people who would
    // actually get the mail (active members).
    memberCount: members.filter((m) => m.status === "active").length,
  };
}

// ---------------------------------------------------------------------
// Schemas
// ---------------------------------------------------------------------

export const createNoticeSchema = z
  .object({
    title: z.string().trim().min(1, "Give the notice a title.").max(200),
    content: z.string().trim().min(1, "Write the notice.").max(10000),
    isPinned: z.boolean().optional(),
    emailTravellers: z.boolean().optional(),
    // Auto-expire (0044): ISO timestamp, or null/omitted = never.
    expiresAt: z.string().datetime({ offset: true }).nullable().optional(),
    // Urgent implies email on first post (attention copy).
    isUrgent: z.boolean().optional(),
  })
  .strict();
export type CreateNoticeInput = z.infer<typeof createNoticeSchema>;

export function parseCreateNotice(body: unknown): CreateNoticeInput {
  return parseStrict(createNoticeSchema, body);
}

export const patchNoticeSchema = z
  .object({
    title: z.string().trim().min(1, "Give the notice a title.").max(200).optional(),
    content: z.string().trim().min(1, "Write the notice.").max(10000).optional(),
    isPinned: z.boolean().optional(),
    // null clears the auto-expire (back to Never).
    expiresAt: z.string().datetime({ offset: true }).nullable().optional(),
    isUrgent: z.boolean().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: "Nothing to change." });
export type PatchNoticeInput = z.infer<typeof patchNoticeSchema>;

export function parsePatchNotice(body: unknown): PatchNoticeInput {
  return parseStrict(patchNoticeSchema, body);
}

// ---------------------------------------------------------------------
// Email preparation (async, runs before the sync transaction)
// ---------------------------------------------------------------------

export interface PreparedNoticeEmail {
  memberId: number;
  toEmail: string;
  subject: string;
  body: string;
}

/**
 * Build the traveller emails for a notice post. Empty when the
 * phone didn't ask to email, or when the portal has no active
 * members. An urgent notice always emails (attention copy) — the
 * phone's urgent toggle turns the email toggle on, and this is the
 * server-side guarantee behind it. Suppressed addresses are
 * dropped here; the queue insert also dedupes on (noticeId,
 * memberId).
 */
export async function prepareNoticeEmails(
  portalId: number,
  input: CreateNoticeInput
): Promise<PreparedNoticeEmail[]> {
  if (!input.emailTravellers && !input.isUrgent) return [];
  const portal = await getPortalById(portalId);
  if (!portal || portal.deletedAt) {
    throw new MobileApiError(404, "portal_not_found", "That trip portal is gone.");
  }
  const members = (await getPortalMembers(portalId)).filter(
    (m) => m.status === "active"
  );
  if (members.length === 0) return [];
  const identity = await loadEmailIdentity();
  const portalUrl = `${process.env.SITE_URL || "http://localhost:3000"}/portal/${portal.slug}`;
  const prepared: PreparedNoticeEmail[] = [];
  for (const member of members) {
    if (await isEmailSuppressed(member.email)) continue;
    const email = portalNoticeEmail(
      member.name,
      portal.name,
      input.title,
      input.content,
      portalUrl,
      identity.siteName,
      { urgent: input.isUrgent ?? false }
    );
    prepared.push({
      memberId: member.id,
      toEmail: member.email,
      subject: email.subject,
      body: email.html,
    });
  }
  return prepared;
}

// ---------------------------------------------------------------------
// Composites (sync, inside withIdempotency)
// ---------------------------------------------------------------------

function loadNoticeTx(
  tx: Tx,
  portalId: number,
  noticeId: number,
  opts?: { includeDeleted?: boolean }
): NoticeRow {
  const row = tx
    .select()
    .from(portalNotices)
    .where(eq(portalNotices.id, noticeId))
    .get();
  // IDOR guard: a notice from another portal reads as missing.
  if (!row || row.portalId !== portalId) {
    throw new MobileApiError(404, "notice_not_found", "That notice is gone.");
  }
  if (row.deletedAt && !opts?.includeDeleted) {
    throw new MobileApiError(404, "notice_not_found", "That notice is gone.");
  }
  return row;
}

export function createNoticeComposite(
  tx: Tx,
  portalId: number,
  input: CreateNoticeInput,
  emails: PreparedNoticeEmail[]
): { status: number; payload: unknown } {
  const portal = loadPortalTx(tx, portalId);
  assertPortalWritable(portal);
  const row = tx
    .insert(portalNotices)
    .values({
      portalId,
      title: input.title,
      content: input.content,
      isPinned: input.isPinned ?? false,
      // Global announcements are a desktop-only blast; the phone
      // schema can't even name the field.
      isGlobalAnnouncement: false,
      expiresAt: input.expiresAt ?? null,
      isUrgent: input.isUrgent ?? false,
      createdAt: nowIso(),
    })
    .returning()
    .get();
  let emailsQueued = 0;
  for (const email of emails) {
    const inserted = tx
      .insert(emailQueue)
      .values({
        toEmail: email.toEmail,
        subject: email.subject,
        body: email.body,
        status: "pending",
        attempts: 0,
        dedupeKey: `portal-notice:${row.id}:member:${email.memberId}`,
      })
      .onConflictDoNothing({ target: emailQueue.dedupeKey })
      .returning({ id: emailQueue.id })
      .get();
    if (inserted) emailsQueued++;
  }
  return {
    status: 201,
    payload: { notice: noticePayload(row), emailsQueued },
  };
}

/** Edits never re-email — a fix-up shouldn't spam travellers twice. */
export function patchNoticeComposite(
  tx: Tx,
  portalId: number,
  noticeId: number,
  input: PatchNoticeInput
): { status: number; payload: unknown } {
  const portal = loadPortalTx(tx, portalId);
  assertPortalWritable(portal);
  loadNoticeTx(tx, portalId, noticeId);
  const patch: Partial<NoticeRow> = {};
  if (input.title !== undefined) patch.title = input.title;
  if (input.content !== undefined) patch.content = input.content;
  if (input.isPinned !== undefined) patch.isPinned = input.isPinned;
  if (input.expiresAt !== undefined) patch.expiresAt = input.expiresAt;
  if (input.isUrgent !== undefined) patch.isUrgent = input.isUrgent;
  tx.update(portalNotices).set(patch).where(eq(portalNotices.id, noticeId)).run();
  const updated = tx
    .select()
    .from(portalNotices)
    .where(eq(portalNotices.id, noticeId))
    .get()!;
  return { status: 200, payload: { notice: noticePayload(updated) } };
}

export function deleteNoticeComposite(
  tx: Tx,
  portalId: number,
  noticeId: number
): { status: number; payload: unknown } {
  const portal = loadPortalTx(tx, portalId);
  assertPortalWritable(portal);
  const row = loadNoticeTx(tx, portalId, noticeId, { includeDeleted: true });
  if (!row.deletedAt) {
    tx.update(portalNotices)
      .set({ deletedAt: nowIso() })
      .where(eq(portalNotices.id, noticeId))
      .run();
  }
  return { status: 200, payload: { deleted: true, noticeId } };
}

export function restoreNoticeComposite(
  tx: Tx,
  portalId: number,
  noticeId: number
): { status: number; payload: unknown } {
  const portal = loadPortalTx(tx, portalId);
  assertPortalWritable(portal);
  const row = loadNoticeTx(tx, portalId, noticeId, { includeDeleted: true });
  if (row.deletedAt) {
    tx.update(portalNotices)
      .set({ deletedAt: null })
      .where(eq(portalNotices.id, noticeId))
      .run();
  }
  const updated = tx
    .select()
    .from(portalNotices)
    .where(eq(portalNotices.id, noticeId))
    .get()!;
  return {
    status: 200,
    payload: { notice: noticePayload(updated), restored: true },
  };
}
