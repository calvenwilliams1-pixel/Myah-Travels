import { NextRequest } from "next/server";
import { MobileApiError } from "@/lib/mobile-api";
import { withIdempotencyAsync } from "@/lib/mobile-api/people";
import {
  deleteBookingForMobile,
  getBookingForMobile,
  parseBookingUpdate,
  updateBookingForMobile,
} from "@/lib/mobile-api/bookings";
import {
  checkJsonContentType,
  checkOrigin,
  mobileError,
  mobileJson,
  requireIdempotencyKey,
  requireMobileAuth,
} from "@/lib/mobile-api/http";

export const dynamic = "force-dynamic";

/** One booking sheet: read, edit (upsert-by-id), delete. */

function bookingId(params: { id: string }): number {
  const id = Number(params.id);
  if (!id) {
    throw new MobileApiError(400, "bad_request", "Something went wrong. Please try again.");
  }
  return id;
}

export async function GET(
  _req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    await requireMobileAuth();
    const result = await getBookingForMobile(bookingId(params));
    return mobileJson(result);
  } catch (err) {
    return mobileError(err);
  }
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    checkJsonContentType(req);
    checkOrigin(req);
    const user = await requireMobileAuth();
    const key = requireIdempotencyKey(req);
    const id = bookingId(params);

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      throw new MobileApiError(400, "bad_request", "Something went wrong. Please try again.");
    }
    const input = parseBookingUpdate(body);

    const result = await withIdempotencyAsync({
      key,
      endpoint: `PATCH /api/m/bookings/${id}`,
      userId: user.id,
      body: input,
      execute: () => updateBookingForMobile(id, input, user.id),
    });

    return mobileJson(result.payload, result.status, {
      ...(result.replayed ? { "Idempotency-Replayed": "true" } : {}),
    });
  } catch (err) {
    return mobileError(err);
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    checkOrigin(req);
    const user = await requireMobileAuth();
    const key = requireIdempotencyKey(req);
    const id = bookingId(params);

    const result = await withIdempotencyAsync({
      key,
      endpoint: `DELETE /api/m/bookings/${id}`,
      userId: user.id,
      body: {},
      execute: () => deleteBookingForMobile(id, user.id),
    });

    return mobileJson(result.payload, result.status, {
      ...(result.replayed ? { "Idempotency-Replayed": "true" } : {}),
    });
  } catch (err) {
    return mobileError(err);
  }
}
