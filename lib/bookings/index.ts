import { and, asc, desc, eq, isNull } from "drizzle-orm";
import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  bookings,
  bookingReservations,
  itineraries,
  people,
  portalMembers,
  portals,
} from "@/drizzle/schema";
import { getFullItinerary } from "@/lib/itineraries";
import {
  buildBookingFromItinerary,
  clean,
  type BookingDraft,
  type ReservationDraft,
} from "./prefill";
import { parseCopied, serializeCopied, toggleCopiedKey } from "./fields";

/**
 * Booking records behind the ClientLinq booking sheet (Step A).
 * Agent-only working data. Pricing columns are agent-only and
 * must never be selected into any client-facing payload.
 */

export class BookingError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export type BookingRow = typeof bookings.$inferSelect;
export type ReservationRow = typeof bookingReservations.$inferSelect;

export interface BookingWithReservations {
  booking: BookingRow;
  reservations: ReservationRow[];
  itineraryTitle: string | null;
}

export async function listBookings() {
  const rows = await db
    .select({
      id: bookings.id,
      bookedBy: bookings.bookedBy,
      clientName: bookings.clientName,
      tripStart: bookings.tripStart,
      tripEnd: bookings.tripEnd,
      itineraryId: bookings.itineraryId,
      itineraryTitle: itineraries.title,
      copiedFields: bookings.copiedFields,
      createdAt: bookings.createdAt,
      updatedAt: bookings.updatedAt,
    })
    .from(bookings)
    .leftJoin(itineraries, eq(bookings.itineraryId, itineraries.id))
    .orderBy(desc(bookings.updatedAt), desc(bookings.id))
    .limit(200);

  const counts = await db
    .select({
      bookingId: bookingReservations.bookingId,
      n: sql<number>`count(*)`,
    })
    .from(bookingReservations)
    .groupBy(bookingReservations.bookingId);
  const countByBooking = new Map(counts.map((c) => [c.bookingId, Number(c.n)]));

  return rows.map((r) => ({
    ...r,
    reservationCount: countByBooking.get(r.id) ?? 0,
    copiedCount: parseCopied(r.copiedFields).length,
  }));
}

export async function getBooking(id: number): Promise<BookingWithReservations | null> {
  const [booking] = await db.select().from(bookings).where(eq(bookings.id, id)).limit(1);
  if (!booking) return null;
  const reservations = await db
    .select()
    .from(bookingReservations)
    .where(eq(bookingReservations.bookingId, id))
    .orderBy(asc(bookingReservations.sortOrder), asc(bookingReservations.id));
  let itineraryTitle: string | null = null;
  if (booking.itineraryId) {
    const [itin] = await db
      .select({ title: itineraries.title })
      .from(itineraries)
      .where(eq(itineraries.id, booking.itineraryId))
      .limit(1);
    itineraryTitle = itin?.title ?? null;
  }
  return { booking, reservations, itineraryTitle };
}

function reservationValues(bookingId: number, r: ReservationDraft, sortOrder: number) {
  return {
    bookingId,
    sortOrder,
    supplierName: clean(r.supplierName),
    confirmationNumber: clean(r.confirmationNumber),
    productType: clean(r.productType),
    departDate: clean(r.departDate),
    departTime: clean(r.departTime),
    departCity: clean(r.departCity),
    returnDate: clean(r.returnDate),
    returnTime: clean(r.returnTime),
    returnCity: clean(r.returnCity),
    propertyName: clean(r.propertyName),
    roomServiceText: clean(r.roomServiceText),
    flightDetails: clean(r.flightDetails),
    remarks: clean(r.remarks),
    publishedFare: r.publishedFare,
    sellingFare: r.sellingFare,
    taxAmount: r.taxAmount,
    commission: r.commission,
  };
}

export async function createBooking(draft: BookingDraft): Promise<number> {
  return db.transaction((tx) => {
    const [booking] = tx
      .insert(bookings)
      .values({
        bookedBy: clean(draft.bookedBy) ?? "Myah",
        clientName: clean(draft.clientName),
        paxNames: clean(draft.paxNames),
        tripStart: clean(draft.tripStart),
        tripEnd: clean(draft.tripEnd),
        itineraryId: draft.itineraryId,
        copiedFields: serializeCopied([]),
        updatedAt: sql`CURRENT_TIMESTAMP`,
      })
      .returning({ id: bookings.id })
      .all();
    draft.reservations.forEach((r, i) => {
      tx.insert(bookingReservations).values(reservationValues(booking.id, r, i)).run();
    });
    return booking.id;
  });
}

export async function createBookingFromItinerary(itineraryId: number): Promise<number> {
  const full = await getFullItinerary(itineraryId);
  if (!full) throw new BookingError(404, "That itinerary is gone.");

  let portal: { name: string; departureDate: string | null; returnDate: string | null } | null =
    null;
  let members: Array<{ name: string | null; canonicalName: string | null }> = [];
  if (full.portalId) {
    const [p] = await db
      .select({
        name: portals.name,
        departureDate: portals.departureDate,
        returnDate: portals.returnDate,
      })
      .from(portals)
      .where(eq(portals.id, full.portalId))
      .limit(1);
    portal = p ?? null;
    members = await db
      .select({ name: portalMembers.name, canonicalName: people.canonicalName })
      .from(portalMembers)
      .leftJoin(people, eq(portalMembers.personId, people.id))
      .where(
        and(
          eq(portalMembers.portalId, full.portalId),
          isNull(portalMembers.deletedAt)
          // No status filter: a paused/banned member is still
          // travelling — portal access state is not travel state
          // (pass1-booking R8). Only deleted members drop out.
        )
      )
      .orderBy(asc(portalMembers.id));
  }

  const draft = buildBookingFromItinerary(full, portal, members);
  return createBooking(draft);
}

export interface BookingUpdate {
  bookedBy?: string;
  clientName?: string | null;
  paxNames?: string | null;
  tripStart?: string | null;
  tripEnd?: string | null;
  reservations?: Array<ReservationDraft & { id?: number | null }>;
}

/**
 * Update a booking. Reservations upsert by id (update existing,
 * insert new, delete removed) so sheet field keys — which embed
 * the reservation id — stay stable across edits and copied marks
 * survive a save.
 */
export async function updateBooking(id: number, data: BookingUpdate): Promise<void> {
  const existing = await getBooking(id);
  if (!existing) throw new BookingError(404, "That booking sheet is gone.");

  db.transaction((tx) => {
    tx.update(bookings)
      .set({
        ...(data.bookedBy !== undefined ? { bookedBy: clean(data.bookedBy) ?? "Myah" } : {}),
        ...(data.clientName !== undefined ? { clientName: clean(data.clientName) } : {}),
        ...(data.paxNames !== undefined ? { paxNames: clean(data.paxNames) } : {}),
        ...(data.tripStart !== undefined ? { tripStart: clean(data.tripStart) } : {}),
        ...(data.tripEnd !== undefined ? { tripEnd: clean(data.tripEnd) } : {}),
        updatedAt: sql`CURRENT_TIMESTAMP`,
      })
      .where(eq(bookings.id, id))
      .run();

    if (data.reservations) {
      const keepIds = new Set<number>();
      data.reservations.forEach((r, i) => {
        if (r.id && existing.reservations.some((e) => e.id === r.id)) {
          keepIds.add(r.id);
          tx.update(bookingReservations)
            .set({ ...reservationValues(id, r, i), updatedAt: sql`CURRENT_TIMESTAMP` })
            .where(eq(bookingReservations.id, r.id))
            .run();
        } else {
          const [inserted] = tx
            .insert(bookingReservations)
            .values(reservationValues(id, r, i))
            .returning({ id: bookingReservations.id })
            .all();
          keepIds.add(inserted.id);
        }
      });
      for (const old of existing.reservations) {
        if (!keepIds.has(old.id)) {
          tx.delete(bookingReservations).where(eq(bookingReservations.id, old.id)).run();
        }
      }
    }
  });
}

export async function deleteBooking(id: number): Promise<void> {
  db.transaction((tx) => {
    // Children first — real FKs have no cascade guarantee.
    tx.delete(bookingReservations).where(eq(bookingReservations.bookingId, id)).run();
    tx.delete(bookings).where(eq(bookings.id, id)).run();
  });
}

export async function setFieldCopied(
  id: number,
  fieldKey: string,
  copied: boolean
): Promise<string[]> {
  const [booking] = await db
    .select({ copiedFields: bookings.copiedFields })
    .from(bookings)
    .where(eq(bookings.id, id))
    .limit(1);
  if (!booking) throw new BookingError(404, "That booking sheet is gone.");
  const next = toggleCopiedKey(parseCopied(booking.copiedFields), fieldKey, copied);
  await db
    .update(bookings)
    .set({ copiedFields: serializeCopied(next), updatedAt: sql`CURRENT_TIMESTAMP` })
    .where(eq(bookings.id, id));
  return next;
}

export async function resetCopied(id: number): Promise<void> {
  const [booking] = await db
    .select({ id: bookings.id })
    .from(bookings)
    .where(eq(bookings.id, id))
    .limit(1);
  if (!booking) throw new BookingError(404, "That booking sheet is gone.");
  await db
    .update(bookings)
    .set({ copiedFields: serializeCopied([]), updatedAt: sql`CURRENT_TIMESTAMP` })
    .where(eq(bookings.id, id));
}
