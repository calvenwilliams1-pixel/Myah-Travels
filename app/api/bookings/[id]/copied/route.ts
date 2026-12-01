import { NextRequest, NextResponse } from "next/server";
import { AuthError, requireAuth } from "@/lib/auth";
import { BookingError, resetCopied, setFieldCopied } from "@/lib/bookings";
import { CopiedToggleSchema } from "@/lib/validation/booking";

export const dynamic = "force-dynamic";

// SECURITY: Single-admin system — requireAuth() only.
// Persists which sheet fields Myah has already pasted into
// ClientLinq, so an interrupted invoice can be resumed.

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    await requireAuth();
    const id = Number(params.id);
    if (!id) return NextResponse.json({ error: "Invalid ID" }, { status: 400 });
    const body = await req.json();
    const parsed = CopiedToggleSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.errors }, { status: 400 });
    }
    const copied = await setFieldCopied(id, parsed.data.fieldKey, parsed.data.copied);
    return NextResponse.json({ copied });
  } catch (e) {
    if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: e.status });
    if (e instanceof BookingError) return NextResponse.json({ error: e.message }, { status: e.status });
    throw e;
  }
}

export async function DELETE(_req: NextRequest, { params }: { params: { id: string } }) {
  try {
    await requireAuth();
    const id = Number(params.id);
    if (!id) return NextResponse.json({ error: "Invalid ID" }, { status: 400 });
    await resetCopied(id);
    return NextResponse.json({ copied: [] });
  } catch (e) {
    if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: e.status });
    if (e instanceof BookingError) return NextResponse.json({ error: e.message }, { status: e.status });
    throw e;
  }
}
