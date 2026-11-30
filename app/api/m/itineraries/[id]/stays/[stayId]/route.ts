import { NextRequest } from "next/server";
import { MobileApiError } from "@/lib/mobile-api";
import { withIdempotencyAsync } from "@/lib/mobile-api/people";
import {
  deleteStayComposite,
  parsePatchStay,
  updateStayComposite,
} from "@/lib/mobile-api/stays";
import {
  checkJsonContentType,
  checkOrigin,
  mobileError,
  mobileJson,
  requireIdempotencyKey,
  requireMobileAuth,
} from "@/lib/mobile-api/http";

export const dynamic = "force-dynamic";

export async function PATCH(
  req: NextRequest,
  { params }: { params: { id: string; stayId: string } }
) {
  try {
    checkJsonContentType(req);
    checkOrigin(req);
    const user = await requireMobileAuth();
    const key = requireIdempotencyKey(req);

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      throw new MobileApiError(400, "bad_request", "Something went wrong. Please try again.");
    }
    const input = parsePatchStay(body);
    const itineraryId = Number(params.id);
    const stayId = Number(params.stayId);

    const result = await withIdempotencyAsync({
      key,
      endpoint: `PATCH /api/m/itineraries/${itineraryId}/stays/${stayId}`,
      userId: user.id,
      body: input,
      execute: () => updateStayComposite(itineraryId, stayId, input),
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
  { params }: { params: { id: string; stayId: string } }
) {
  try {
    checkOrigin(req);
    const user = await requireMobileAuth();
    const key = requireIdempotencyKey(req);
    const itineraryId = Number(params.id);
    const stayId = Number(params.stayId);

    const result = await withIdempotencyAsync({
      key,
      endpoint: `DELETE /api/m/itineraries/${itineraryId}/stays/${stayId}`,
      userId: user.id,
      body: {},
      execute: () => deleteStayComposite(itineraryId, stayId),
    });

    return mobileJson(result.payload, result.status, {
      ...(result.replayed ? { "Idempotency-Replayed": "true" } : {}),
    });
  } catch (err) {
    return mobileError(err);
  }
}
