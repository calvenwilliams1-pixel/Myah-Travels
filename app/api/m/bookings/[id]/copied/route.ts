import { NextRequest } from "next/server";
import { MobileApiError } from "@/lib/mobile-api";
import { withIdempotencyAsync } from "@/lib/mobile-api/people";
import {
  parseCopiedToggle,
  resetCopiedForMobile,
  setCopiedForMobile,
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

/**
 * Copied marks for one sheet — the same copied_fields record the
 * desktop sheet writes, so marks made on the phone show on the
 * computer and vice versa.
 */

function bookingId(params: { id: string }): number {
  const id = Number(params.id);
  if (!id) {
    throw new MobileApiError(400, "bad_request", "Something went wrong. Please try again.");
  }
  return id;
}

export async function POST(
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
    const input = parseCopiedToggle(body);

    const result = await withIdempotencyAsync({
      key,
      endpoint: `POST /api/m/bookings/${id}/copied`,
      userId: user.id,
      body: input,
      execute: () => setCopiedForMobile(id, input),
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
      endpoint: `DELETE /api/m/bookings/${id}/copied`,
      userId: user.id,
      body: {},
      execute: () => resetCopiedForMobile(id),
    });

    return mobileJson(result.payload, result.status, {
      ...(result.replayed ? { "Idempotency-Replayed": "true" } : {}),
    });
  } catch (err) {
    return mobileError(err);
  }
}
