import { and, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import fs from "fs/promises";
import path from "path";
import { db } from "@/lib/db";
import {
  clientAttachments,
  clients,
  people,
  personNotes,
  personTripHistory,
  portals,
} from "@/drizzle/schema";
import { MobileApiError } from "./index";
import {
  findDuplicateClients,
  getClientAttachments,
  updateClientNotes,
  updateClientStatus,
} from "@/lib/clients";
import { getPersonByEmail } from "@/lib/clients/people";

/**
 * Clients & People composites for /api/m (clients-on-phone build,
 * 2026-11-30). Two record kinds share the People hub:
 *
 * - Inquiries (`clients` table): contact-form leads. List payloads
 *   never carry email/phone/notes — detail only.
 * - People (`people` table): the client book. Notes are
 *   `person_notes` (portal_id null = general memory).
 *
 * PII discipline: nothing here logs request bodies, search text, or
 * record contents. Routes add Cache-Control: no-store via mobileJson.
 */

export const INQUIRY_STATUSES = ["new", "contacted", "booked", "archived"] as const;
export type InquiryStatus = (typeof INQUIRY_STATUSES)[number];

const UPLOADS_DIR =
  process.env.UPLOADS_DIR || path.join(process.cwd(), "data", "uploads");

// ---------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------

function escapeLike(raw: string): string {
  return raw.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

interface KeysetCursor {
  k: string;
  i: number;
}

function encodeCursor(c: KeysetCursor): string {
  return Buffer.from(JSON.stringify(c), "utf8").toString("base64url");
}

function decodeCursor(raw: string | null | undefined): KeysetCursor | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
    if (typeof parsed?.k === "string" && typeof parsed?.i === "number") {
      return parsed as KeysetCursor;
    }
  } catch {
    // fall through
  }
  return null;
}

function notFound(what: string): MobileApiError {
  return new MobileApiError(404, "not_found", `${what} not found.`);
}

/** Count of inquiries waiting for a first reply (nav badge + hub). */
export async function newInquiryCount(): Promise<number> {
  const rows = await db
    .select({ n: sql<number>`COUNT(*)` })
    .from(clients)
    .where(
      and(
        eq(clients.status, "new"),
        isNull(clients.deletedAt),
        eq(clients.isAnonymized, false)
      )
    );
  return Number(rows[0]?.n ?? 0);
}

// ---------------------------------------------------------------------
// Inquiries — list
// ---------------------------------------------------------------------

export interface InquiryListItem {
  id: number;
  fullName: string;
  destination: string | null;
  status: string;
  createdAt: string | null;
  hasAttachments: boolean;
}

export async function listInquiriesForMobile(opts: {
  status?: string | null;
  q?: string | null;
  cursor?: string | null;
  limit?: number;
}): Promise<{
  items: InquiryListItem[];
  nextCursor: string | null;
  counts: Record<InquiryStatus, number>;
}> {
  const limit = Math.min(Math.max(opts.limit ?? 25, 1), 50);

  const countRows = await db
    .select({ status: clients.status, n: sql<number>`COUNT(*)` })
    .from(clients)
    .where(and(isNull(clients.deletedAt), eq(clients.isAnonymized, false)))
    .groupBy(clients.status);
  const counts: Record<InquiryStatus, number> = {
    new: 0,
    contacted: 0,
    booked: 0,
    archived: 0,
  };
  for (const r of countRows) {
    if (r.status && r.status in counts) {
      counts[r.status as InquiryStatus] = Number(r.n);
    }
  }

  const conditions = [isNull(clients.deletedAt), eq(clients.isAnonymized, false)];
  if (opts.status && (INQUIRY_STATUSES as readonly string[]).includes(opts.status)) {
    conditions.push(eq(clients.status, opts.status));
  }
  const q = opts.q?.trim();
  if (q) {
    const pattern = `%${escapeLike(q)}%`;
    const searchCond = or(
      sql`${clients.fullName} LIKE ${pattern} ESCAPE '\\'`,
      sql`${clients.email} LIKE ${pattern} ESCAPE '\\'`,
      sql`${clients.destination} LIKE ${pattern} ESCAPE '\\'`
    );
    if (searchCond) conditions.push(searchCond);
  }

  const sortCol = sql`COALESCE(${clients.createdAt}, '')`;
  const cursor = decodeCursor(opts.cursor);
  if (cursor) {
    conditions.push(
      or(
        sql`${sortCol} < ${cursor.k}`,
        and(sql`${sortCol} = ${cursor.k}`, sql`${clients.id} < ${cursor.i}`)
      )!
    );
  }

  const rows = await db
    .select({
      id: clients.id,
      fullName: clients.fullName,
      destination: clients.destination,
      status: clients.status,
      createdAt: clients.createdAt,
      attachmentCount: sql<number>`(SELECT COUNT(*) FROM client_attachments ca WHERE ca.client_id = ${clients.id} AND ca.deleted_at IS NULL)`,
    })
    .from(clients)
    .where(and(...conditions))
    .orderBy(desc(sortCol), desc(clients.id))
    .limit(limit + 1);

  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  const nextCursor =
    rows.length > limit && last
      ? encodeCursor({ k: last.createdAt ?? "", i: last.id })
      : null;

  return {
    items: page.map((r) => ({
      id: r.id,
      fullName: r.fullName,
      destination: r.destination,
      status: r.status ?? "new",
      createdAt: r.createdAt,
      hasAttachments: Number(r.attachmentCount) > 0,
    })),
    nextCursor,
    counts,
  };
}

// ---------------------------------------------------------------------
// Inquiries — detail
// ---------------------------------------------------------------------

const EXT_MIME: Record<string, string> = {
  ".pdf": "application/pdf",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".doc": "application/msword",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xls": "application/vnd.ms-excel",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".txt": "text/plain",
};

export interface InquiryAttachment {
  id: number;
  filename: string;
  mime: string;
  size: number | null;
  url: string;
}

export interface InquiryDetail {
  inquiry: {
    id: number;
    fullName: string;
    phone: string | null;
    email: string | null;
    howFound: string | null;
    destination: string | null;
    tripDurationDays: number | null;
    departureMonthYear: string | null;
    returnMonthYear: string | null;
    bestTimeToContact: string | null;
    customStatement: string | null;
    notes: string | null;
    status: string;
    createdAt: string | null;
    updatedAt: string | null;
  };
  attachments: InquiryAttachment[];
  person: { id: number; name: string } | null;
  consent: { given: boolean; at: string | null };
  possibleDuplicates: { id: number; fullName: string; createdAt: string | null; status: string }[];
}

/** The person linked to an inquiry: explicit link first, then email. */
async function personForInquiry(inquiry: {
  id: number;
  email: string | null;
}): Promise<{ id: number; name: string } | null> {
  const byLink = await db
    .select()
    .from(people)
    .where(and(eq(people.inquiryId, inquiry.id), isNull(people.deletedAt)))
    .limit(1);
  const found = byLink[0] ??
    (inquiry.email ? await getPersonByEmail(inquiry.email) : null);
  if (!found || found.deletedAt) return null;
  return { id: found.id, name: found.canonicalName?.trim() || found.email };
}

export async function getInquiryDetailForMobile(id: number): Promise<InquiryDetail> {
  const rows = await db
    .select()
    .from(clients)
    .where(
      and(
        eq(clients.id, id),
        isNull(clients.deletedAt),
        eq(clients.isAnonymized, false)
      )
    )
    .limit(1);
  const inquiry = rows[0];
  if (!inquiry) throw notFound("Inquiry");

  const [attachmentRows, person, dupRows] = await Promise.all([
    getClientAttachments(id),
    personForInquiry(inquiry),
    findDuplicateClients(inquiry.email ?? undefined, inquiry.phone ?? undefined),
  ]);

  const attachments: InquiryAttachment[] = [];
  for (const att of attachmentRows) {
    let size: number | null = null;
    try {
      const stat = await fs.stat(path.join(UPLOADS_DIR, att.filePath));
      size = stat.size;
    } catch {
      size = null;
    }
    const ext = path.extname(att.filePath).toLowerCase();
    attachments.push({
      id: att.id,
      filename: att.fileName || path.basename(att.filePath),
      mime: att.fileType || EXT_MIME[ext] || "application/octet-stream",
      size,
      url: `/api/uploads/${att.filePath}`,
    });
  }

  return {
    inquiry: {
      id: inquiry.id,
      fullName: inquiry.fullName,
      phone: inquiry.phone,
      email: inquiry.email,
      howFound: inquiry.howFound,
      destination: inquiry.destination,
      tripDurationDays: inquiry.tripDurationDays,
      departureMonthYear: inquiry.departureMonthYear,
      returnMonthYear: inquiry.returnMonthYear,
      bestTimeToContact: inquiry.bestTimeToContact,
      customStatement: inquiry.customStatement,
      notes: inquiry.notes,
      status: inquiry.status ?? "new",
      createdAt: inquiry.createdAt,
      updatedAt: inquiry.updatedAt,
    },
    attachments,
    person,
    consent: { given: !!inquiry.consentToContact, at: inquiry.consentGivenAt },
    possibleDuplicates: dupRows
      .filter((d) => d.id !== id)
      .slice(0, 3)
      .map((d) => ({
        id: d.id,
        fullName: d.fullName,
        createdAt: d.createdAt,
        status: d.status ?? "new",
      })),
  };
}

// ---------------------------------------------------------------------
// Inquiries — PATCH (field-level: {status} XOR {notes})
// ---------------------------------------------------------------------

const patchInquirySchema = z
  .object({
    status: z.enum(INQUIRY_STATUSES).optional(),
    notes: z.string().max(20000).optional(),
    expectedUpdatedAt: z.string().nullable().optional(),
  })
  .refine(
    (v) => (v.status !== undefined) !== (v.notes !== undefined),
    "Send exactly one of status or notes."
  );

export type PatchInquiryInput = z.infer<typeof patchInquirySchema>;

export function parsePatchInquiry(body: unknown): PatchInquiryInput {
  const parsed = patchInquirySchema.safeParse(body);
  if (!parsed.success) {
    throw new MobileApiError(400, "bad_request", "Something went wrong. Please try again.");
  }
  return parsed.data;
}

export async function patchInquiryForMobile(
  id: number,
  input: PatchInquiryInput
): Promise<{ status: number; payload: unknown }> {
  const rows = await db
    .select()
    .from(clients)
    .where(
      and(
        eq(clients.id, id),
        isNull(clients.deletedAt),
        eq(clients.isAnonymized, false)
      )
    )
    .limit(1);
  const current = rows[0];
  if (!current) throw notFound("Inquiry");

  if (
    input.expectedUpdatedAt !== undefined &&
    (input.expectedUpdatedAt ?? null) !== (current.updatedAt ?? null)
  ) {
    throw new MobileApiError(
      409,
      "stale_edit",
      "This inquiry changed somewhere else. Refresh to see the latest.",
      {
        currentUpdatedAt: current.updatedAt ?? "",
        currentStatus: current.status ?? "new",
      }
    );
  }

  if (input.notes !== undefined) {
    // Once the inquiry became a client, notes live on the person.
    const person = await personForInquiry(current);
    if (person) {
      throw new MobileApiError(
        409,
        "notes_locked",
        "These notes are read-only now. Add new notes under Client notes."
      );
    }
    const trimmed = input.notes.trim();
    const updated = await updateClientNotes(id, trimmed ? trimmed : null);
    if (!updated) throw notFound("Inquiry");
    return {
      status: 200,
      payload: { inquiry: { id: updated.id, notes: updated.notes, updatedAt: updated.updatedAt } },
    };
  }

  const updated = await updateClientStatus(id, input.status!);
  if (!updated) throw notFound("Inquiry");
  return {
    status: 200,
    payload: { inquiry: { id: updated.id, status: updated.status, updatedAt: updated.updatedAt } },
  };
}

// ---------------------------------------------------------------------
// People — list + detail
// ---------------------------------------------------------------------

export interface PersonListItem {
  id: number;
  name: string;
  email: string;
  tripCount: number;
  updatedAt: string | null;
}

export async function listPeopleForMobile(opts: {
  q?: string | null;
  cursor?: string | null;
  limit?: number;
}): Promise<{ items: PersonListItem[]; nextCursor: string | null }> {
  const limit = Math.min(Math.max(opts.limit ?? 25, 1), 50);
  const conditions = [isNull(people.deletedAt)];
  const q = opts.q?.trim();
  if (q) {
    const pattern = `%${escapeLike(q)}%`;
    const searchCond = or(
      sql`${people.canonicalName} LIKE ${pattern} ESCAPE '\\'`,
      sql`${people.email} LIKE ${pattern} ESCAPE '\\'`
    );
    if (searchCond) conditions.push(searchCond);
  }

  const sortCol = sql`COALESCE(${people.updatedAt}, ${people.createdAt}, '')`;
  const cursor = decodeCursor(opts.cursor);
  if (cursor) {
    conditions.push(
      or(
        sql`${sortCol} < ${cursor.k}`,
        and(sql`${sortCol} = ${cursor.k}`, sql`${people.id} < ${cursor.i}`)
      )!
    );
  }

  const rows = await db
    .select({
      id: people.id,
      email: people.email,
      canonicalName: people.canonicalName,
      updatedAt: people.updatedAt,
      createdAt: people.createdAt,
      tripCount: sql<number>`(SELECT COUNT(*) FROM person_trip_history pth WHERE pth.person_id = ${people.id})`,
    })
    .from(people)
    .where(and(...conditions))
    .orderBy(desc(sortCol), desc(people.id))
    .limit(limit + 1);

  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  const nextCursor =
    rows.length > limit && last
      ? encodeCursor({ k: last.updatedAt ?? last.createdAt ?? "", i: last.id })
      : null;

  return {
    items: page.map((r) => ({
      id: r.id,
      name: r.canonicalName?.trim() || r.email,
      email: r.email,
      tripCount: Number(r.tripCount),
      updatedAt: r.updatedAt,
    })),
    nextCursor,
  };
}

export interface PersonNoteItem {
  id: number;
  content: string;
  portalId: number | null;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface PersonTripItem {
  id: number;
  portalId: number | null;
  portalExists: boolean;
  tripTitle: string;
  tripStartDate: string | null;
  tripEndDate: string | null;
  destination: string | null;
}

export interface PersonDetail {
  person: {
    id: number;
    name: string;
    email: string;
    inquiryId: number | null;
    createdAt: string | null;
    updatedAt: string | null;
  };
  trips: PersonTripItem[];
  notes: {
    global: PersonNoteItem[];
    byTrip: { portalId: number; portalName: string | null; notes: PersonNoteItem[] }[];
  };
}

export async function getPersonDetailForMobile(id: number): Promise<PersonDetail> {
  const rows = await db
    .select()
    .from(people)
    .where(and(eq(people.id, id), isNull(people.deletedAt)))
    .limit(1);
  const person = rows[0];
  if (!person) throw notFound("Client");

  const [tripRows, noteRows] = await Promise.all([
    db
      .select()
      .from(personTripHistory)
      .where(eq(personTripHistory.personId, id))
      .orderBy(desc(personTripHistory.tripStartDate), desc(personTripHistory.createdAt)),
    db
      .select()
      .from(personNotes)
      .where(and(eq(personNotes.personId, id), isNull(personNotes.deletedAt)))
      .orderBy(desc(personNotes.createdAt)),
  ]);

  // Which portals still exist (for trip links + note group labels)?
  const portalIds = Array.from(
    new Set(
      [...tripRows.map((t) => t.portalId), ...noteRows.map((n) => n.portalId)].filter(
        (v): v is number => v != null
      )
    )
  );
  const portalNameById = new Map<number, string>();
  if (portalIds.length > 0) {
    const portalRows = await db
      .select({ id: portals.id, name: portals.name })
      .from(portals)
      .where(and(inArray(portals.id, portalIds), isNull(portals.deletedAt)));
    for (const p of portalRows) portalNameById.set(p.id, p.name);
  }

  const toNote = (n: (typeof noteRows)[number]): PersonNoteItem => ({
    id: n.id,
    content: n.content,
    portalId: n.portalId,
    createdAt: n.createdAt,
    updatedAt: n.updatedAt,
  });

  const global: PersonNoteItem[] = [];
  const byTripMap = new Map<number, PersonNoteItem[]>();
  for (const n of noteRows) {
    if (n.portalId == null) {
      global.push(toNote(n));
    } else {
      const arr = byTripMap.get(n.portalId) ?? [];
      arr.push(toNote(n));
      byTripMap.set(n.portalId, arr);
    }
  }

  return {
    person: {
      id: person.id,
      name: person.canonicalName?.trim() || person.email,
      email: person.email,
      inquiryId: person.inquiryId,
      createdAt: person.createdAt,
      updatedAt: person.updatedAt,
    },
    trips: tripRows.map((t) => ({
      id: t.id,
      portalId: t.portalId,
      portalExists: t.portalId != null && portalNameById.has(t.portalId),
      tripTitle: t.tripTitle,
      tripStartDate: t.tripStartDate,
      tripEndDate: t.tripEndDate,
      destination: t.destination,
    })),
    notes: {
      global,
      byTrip: Array.from(byTripMap.entries()).map(([portalId, notes]) => ({
        portalId,
        portalName: portalNameById.get(portalId) ?? null,
        notes,
      })),
    },
  };
}

// ---------------------------------------------------------------------
// People — notes CRUD (ownership enforced)
// ---------------------------------------------------------------------

const noteContentSchema = z.object({
  content: z.string().trim().min(1).max(20000),
  portalId: z.number().int().positive().nullable().optional(),
});

export function parseCreateNote(body: unknown): { content: string; portalId: number | null } {
  const parsed = noteContentSchema.safeParse(body);
  if (!parsed.success) {
    // 422, not 400: the phone outbox drops a queued note only
    // on 422 (see lib/mobile-api/outbox.ts); a 400 here would
    // retry a permanently-invalid note forever.
    throw new MobileApiError(422, "validation_failed", "Write something first.");
  }
  return { content: parsed.data.content, portalId: parsed.data.portalId ?? null };
}

export function parseUpdateNote(body: unknown): { content: string } {
  const parsed = z.object({ content: z.string().trim().min(1).max(20000) }).safeParse(body);
  if (!parsed.success) {
    throw new MobileApiError(400, "bad_request", "Write something first.");
  }
  return parsed.data;
}

async function requirePerson(personId: number) {
  const rows = await db
    .select()
    .from(people)
    .where(and(eq(people.id, personId), isNull(people.deletedAt)))
    .limit(1);
  if (!rows[0]) throw notFound("Client");
  return rows[0];
}

async function requireOwnedNote(personId: number, noteId: number) {
  const rows = await db
    .select()
    .from(personNotes)
    .where(
      and(
        eq(personNotes.id, noteId),
        eq(personNotes.personId, personId),
        isNull(personNotes.deletedAt)
      )
    )
    .limit(1);
  if (!rows[0]) throw notFound("Note");
  return rows[0];
}

export async function createPersonNoteForMobile(
  personId: number,
  input: { content: string; portalId: number | null }
): Promise<{ status: number; payload: unknown }> {
  await requirePerson(personId);
  if (input.portalId != null) {
    const portalRows = await db
      .select({ id: portals.id })
      .from(portals)
      .where(and(eq(portals.id, input.portalId), isNull(portals.deletedAt)))
      .limit(1);
    if (!portalRows[0]) {
      throw new MobileApiError(400, "bad_request", "That trip isn't there anymore.");
    }
  }
  const created = await db
    .insert(personNotes)
    .values({ personId, portalId: input.portalId, content: input.content })
    .returning();
  const note = created[0];
  return {
    status: 201,
    payload: {
      note: {
        id: note.id,
        content: note.content,
        portalId: note.portalId,
        createdAt: note.createdAt,
        updatedAt: note.updatedAt,
      } satisfies PersonNoteItem,
    },
  };
}

export async function updatePersonNoteForMobile(
  personId: number,
  noteId: number,
  input: { content: string }
): Promise<{ status: number; payload: unknown }> {
  await requirePerson(personId);
  await requireOwnedNote(personId, noteId);
  const updated = await db
    .update(personNotes)
    .set({ content: input.content, updatedAt: new Date().toISOString() })
    .where(
      and(
        eq(personNotes.id, noteId),
        eq(personNotes.personId, personId),
        isNull(personNotes.deletedAt)
      )
    )
    .returning();
  const note = updated[0];
  if (!note) throw notFound("Note");
  return {
    status: 200,
    payload: {
      note: {
        id: note.id,
        content: note.content,
        portalId: note.portalId,
        createdAt: note.createdAt,
        updatedAt: note.updatedAt,
      } satisfies PersonNoteItem,
    },
  };
}

export async function deletePersonNoteForMobile(
  personId: number,
  noteId: number
): Promise<{ status: number; payload: unknown }> {
  await requirePerson(personId);
  await requireOwnedNote(personId, noteId);
  await db
    .update(personNotes)
    .set({ deletedAt: new Date().toISOString() })
    .where(
      and(
        eq(personNotes.id, noteId),
        eq(personNotes.personId, personId),
        isNull(personNotes.deletedAt)
      )
    );
  return { status: 200, payload: { deleted: true } };
}

// ---------------------------------------------------------------------
// Cross-links: member email → person id (one batched query)
// ---------------------------------------------------------------------

export async function resolvePersonIdsByEmails(
  emails: string[]
): Promise<Map<string, number>> {
  const normalized = Array.from(
    new Set(emails.map((e) => e.trim().toLowerCase()).filter(Boolean))
  );
  const map = new Map<string, number>();
  if (normalized.length === 0) return map;
  const rows = await db
    .select({ id: people.id, email: people.email })
    .from(people)
    .where(and(inArray(people.email, normalized), isNull(people.deletedAt)));
  for (const r of rows) map.set(r.email, r.id);
  return map;
}
