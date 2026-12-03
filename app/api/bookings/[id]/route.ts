import { NextRequest, NextResponse } from "next/server";
import { AuthError, requireAuth } from "@/lib/auth";
import { BookingError, deleteBooking, getBooking, updateBooking } from "@/lib/bookings";
import { BookingUpdateSchema } from "@/lib/validation/booking";

export const dynamic = "force-dynamic";

// SECURITY: Single-admin system — requireAuth() only.

export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  try {
    await requireAuth();
    const id = Number(params.id);
    if (!id) return NextResponse.json({ error: "Invalid ID" }, { status: 400 });
    const found = await getBooking(id);
    if (!found) return NextResponse.json({ error: "Not found" }, { status: 404 });
    return NextResponse.json(found);
  } catch (e) {
    if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: e.status });
    throw e;
  }
}

export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await requireAuth();
    const actor = { userId: Number(user.id), via: "desktop" as const };
    const id = Number(params.id);
    if (!id) return NextResponse.json({ error: "Invalid ID" }, { status: 400 });
    const body = await req.json();
    const parsed = BookingUpdateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.errors }, { status: 400 });
    }
    await updateBooking(id, {
      ...parsed.data,
      reservations: parsed.data.reservations?.map((r) => ({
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
    return NextResponse.json({ success: true });
  } catch (e) {
    if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: e.status });
    if (e instanceof BookingError) return NextResponse.json({ error: e.message }, { status: e.status });
    throw e;
  }
}

export async function DELETE(_req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await requireAuth();
    const actor = { userId: Number(user.id), via: "desktop" as const };
    const id = Number(params.id);
    if (!id) return NextResponse.json({ error: "Invalid ID" }, { status: 400 });
    await deleteBooking(id, actor);
    return NextResponse.json({ success: true });
  } catch (e) {
    if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: e.status });
    if (e instanceof BookingError) return NextResponse.json({ error: e.message }, { status: e.status });
    throw e;
  }
}
