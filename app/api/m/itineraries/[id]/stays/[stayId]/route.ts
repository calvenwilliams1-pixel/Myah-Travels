import { NextRequest } from "next/server";
import { MobileApiError } from "@/lib/mobile-api";
import { withIdempotencyAsync } from "@/lib/mobile-api/people";
import {
  deleteStayComposite,
  effectiveStayRecordValues,
  parsePatchStay,
  readStayRecordValues,
  updateStayComposite,
} from "@/lib/mobile-api/stays";
import { recordStaySave } from "@/lib/suggestions/record";
import { recordSuggestionTelemetry } from "@/lib/mobile-api/suggestions";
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

    // Pre-save values for change-only suggestion recording.
    const oldValues = await readStayRecordValues(stayId);

    const result = await withIdempotencyAsync({
      key,
      endpoint: `PATCH /api/m/itineraries/${itineraryId}/stays/${stayId}`,
      userId: user.id,
      body: input,
      execute: () => updateStayComposite(itineraryId, stayId, input, { userId: user.id, via: "m" }),
    });

    if (!result.replayed && result.status >= 200 && result.status < 300 && oldValues) {
      await recordStaySave(oldValues, effectiveStayRecordValues(oldValues, input));
      await recordSuggestionTelemetry(input.sugg);
    }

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
      execute: () => deleteStayComposite(itineraryId, stayId, { userId: user.id, via: "m" }),
    });

    return mobileJson(result.payload, result.status, {
      ...(result.replayed ? { "Idempotency-Replayed": "true" } : {}),
    });
  } catch (err) {
    return mobileError(err);
  }
}
