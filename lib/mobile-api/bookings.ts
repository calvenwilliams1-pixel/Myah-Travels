import { MobileApiError } from "./index";
import type { ActivityActor } from "@/lib/logging";
import {
  BookingError,
  createBooking,
  createBookingFromItinerary,
  deleteBooking,
  getBooking,
  listBookings,
  resetCopied,
  setFieldCopied,
  updateBooking,
} from "@/lib/bookings";
import {
  BookingUpdateSchema,
  CopiedToggleSchema,
  CreateBookingSchema,
} from "@/lib/validation/booking";

/**
 * Booking sheets for the phone (parity fix slice E, audit row 64).
 * Thin wrappers over lib/bookings — the same functions the desktop
 * /api/bookings routes call — so a sheet is one record shared by
 * both surfaces: copied marks made on the phone show on the
 * computer and vice versa. Agent-only working data (incl.
 * pricing); never reachable from portals. No passport / DOB /
 * citizenship / card fields exist anywhere in this flow.
 */

function toMobileError(err: unknown): unknown {
  if (err instanceof BookingError) {
    return new MobileApiError(
      err.status,
      err.status === 404 ? "not_found" : "booking_error",
      err.message
    );
  }
  return err;
}

function parseWith<T>(schema: { safeParse: (body: unknown) => { success: boolean; data?: T; error?: { issues: Array<{ path: unknown[]; message: string }> } } }, body: unknown): T {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    const fields: Record<string, string> = {};
    for (const issue of parsed.error?.issues ?? []) {
      const key = String(issue.path[0] ?? "body");
      if (!fields[key]) fields[key] = issue.message;
    }
    throw new MobileApiError(
      422,
      "validation_failed",
      "Please check what you entered.",
      fields
    );
  }
  return parsed.data as T;
}

export type CreateBookingInput = ReturnType<typeof parseCreateBooking>;
export function parseCreateBooking(body: unknown) {
  return parseWith(CreateBookingSchema, body ?? {});
}

export type BookingUpdateInput = ReturnType<typeof parseBookingUpdate>;
export function parseBookingUpdate(body: unknown) {
  return parseWith(BookingUpdateSchema, body);
}

export type CopiedToggleInput = ReturnType<typeof parseCopiedToggle>;
export function parseCopiedToggle(body: unknown) {
  return parseWith(CopiedToggleSchema, body);
}

export async function listBookingsForMobile() {
  const bookings = await listBookings();
  return { bookings };
}

export async function getBookingForMobile(id: number) {
  const found = await getBooking(id);
  if (!found) {
    throw new MobileApiError(404, "not_found", "That booking sheet is gone.");
  }
  return found;
}

export async function createBookingForMobile(
  input: CreateBookingInput,
  userId?: number
): Promise<{ status: number; payload: unknown }> {
  const actor: ActivityActor | undefined =
    userId !== undefined ? { userId, via: "m" } : undefined;
  try {
    const id = input.fromItineraryId
      ? await createBookingFromItinerary(input.fromItineraryId, actor)
      : await createBooking({
          bookedBy: "Myah",
          clientName: null,
          paxNames: null,
          tripStart: null,
          tripEnd: null,
          itineraryId: null,
          reservations: [],
        }, actor);
    return { status: 201, payload: { id } };
  } catch (err) {
    throw toMobileError(err);
  }
}

export async function updateBookingForMobile(
  id: number,
  input: BookingUpdateInput,
  userId?: number
): Promise<{ status: number; payload: unknown }> {
  const actor: ActivityActor | undefined =
    userId !== undefined ? { userId, via: "m" } : undefined;
  try {
    await updateBooking(id, {
      ...input,
      reservations: input.reservations?.map((r) => ({
        id: r.id ?? null,
        supplierName: r.supplierName ?? null,
        confirmationNumber: r.confirmationNumber ?? null,
        productType: r.productType ?? null,
        departDate: r.departDate ?? null,
        departTime: r.departTime ?? null,
        departCity: r.departCity ?? null,
        returnDate: r.returnDate ?? null,
        returnTime: r.returnTime ?? null,
        returnCity: r.returnCity ?? null,
        propertyName: r.propertyName ?? null,
        roomServiceText: r.roomServiceText ?? null,
        flightDetails: r.flightDetails ?? null,
        remarks: r.remarks ?? null,
        publishedFare: r.publishedFare ?? null,
        sellingFare: r.sellingFare ?? null,
        taxAmount: r.taxAmount ?? null,
        commission: r.commission ?? null,
      })),
    }, actor);
    return { status: 200, payload: { success: true } };
  } catch (err) {
    throw toMobileError(err);
  }
}

export async function deleteBookingForMobile(
  id: number,
  userId?: number
): Promise<{ status: number; payload: unknown }> {
  const actor: ActivityActor | undefined =
    userId !== undefined ? { userId, via: "m" } : undefined;
  try {
    await deleteBooking(id, actor);
    return { status: 200, payload: { success: true } };
  } catch (err) {
    throw toMobileError(err);
  }
}

export async function setCopiedForMobile(
  id: number,
  input: CopiedToggleInput
): Promise<{ status: number; payload: unknown }> {
  try {
    const copied = await setFieldCopied(id, input.fieldKey, input.copied);
    return { status: 200, payload: { copied } };
  } catch (err) {
    throw toMobileError(err);
  }
}

export async function resetCopiedForMobile(
  id: number
): Promise<{ status: number; payload: unknown }> {
  try {
    await resetCopied(id);
    return { status: 200, payload: { copied: [] } };
  } catch (err) {
    throw toMobileError(err);
  }
}
