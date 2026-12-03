import { NextRequest, NextResponse } from "next/server";
import { AuthError, requireAuth } from "@/lib/auth";
import {
  BookingError,
  createBooking,
  createBookingFromItinerary,
  listBookings,
} from "@/lib/bookings";
import { CreateBookingSchema } from "@/lib/validation/booking";

// Force dynamic: reads the DB and requires auth.
export const dynamic = "force-dynamic";

// SECURITY: Single-admin system — requireAuth() only. Agent-only
// working data (incl. pricing); never reachable from portals.

export async function GET() {
  try {
    await requireAuth();
    const rows = await listBookings();
    return NextResponse.json({ bookings: rows });
  } catch (e) {
    if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: e.status });
    throw e;
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requireAuth();
    const actor = { userId: Number(user.id), via: "desktop" as const };
    const body = await req.json().catch(() => ({}));
    const parsed = CreateBookingSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.errors }, { status: 400 });
    }
    const id = parsed.data.fromItineraryId
      ? await createBookingFromItinerary(parsed.data.fromItineraryId, actor)
      : await createBooking({
          bookedBy: "Myah",
          clientName: null,
          paxNames: null,
          tripStart: null,
          tripEnd: null,
          itineraryId: null,
          reservations: [],
        }, actor);
    return NextResponse.json({ id }, { status: 201 });
  } catch (e) {
    if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: e.status });
    if (e instanceof BookingError) return NextResponse.json({ error: e.message }, { status: e.status });
    throw e;
  }
}
