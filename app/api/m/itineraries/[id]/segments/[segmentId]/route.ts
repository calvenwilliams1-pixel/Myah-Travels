import { NextRequest } from "next/server";
import {
  MobileApiError,
  deleteSegmentComposite,
  effectiveSegmentRecordValues,
  parsePatchSegment,
  readSegmentRecordValues,
  updateSegmentComposite,
  withIdempotency,
} from "@/lib/mobile-api";
import { recordSegmentSave } from "@/lib/suggestions/record";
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

/** Undo for a just-created segment, or Remove from the edit sheet.
 * Idempotent: already-gone converges. Returns a tombstoneId so the
 * phone can offer Undo. */
export async function DELETE(
  req: NextRequest,
  { params }: { params: { id: string; segmentId: string } }
) {
  try {
    checkOrigin(req);
    const user = await requireMobileAuth();
    const key = requireIdempotencyKey(req);
    const itineraryId = Number(params.id);
    const segmentId = Number(params.segmentId);

    const result = withIdempotency({
      key,
      endpoint: `DELETE /api/m/itineraries/${itineraryId}/segments/${segmentId}`,
      userId: user.id,
      body: {},
      execute: (tx) => deleteSegmentComposite(tx, itineraryId, segmentId, { userId: user.id, via: "m" }),
    });

    return mobileJson(result.payload, result.status, {
      ...(result.replayed ? { "Idempotency-Replayed": "true" } : {}),
    });
  } catch (err) {
    return mobileError(err);
  }
}

/** Partial edit from the phone sheet. Only sent fields change. */
export async function PATCH(
  req: NextRequest,
  { params }: { params: { id: string; segmentId: string } }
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
    const input = parsePatchSegment(body);
    const itineraryId = Number(params.id);
    const segmentId = Number(params.segmentId);

    // Pre-save values for change-only suggestion recording
    // (read outside the write transaction).
    const oldValues = readSegmentRecordValues(segmentId);

    const result = withIdempotency({
      key,
      endpoint: `PATCH /api/m/itineraries/${itineraryId}/segments/${segmentId}`,
      userId: user.id,
      body: input,
      execute: (tx) => updateSegmentComposite(tx, itineraryId, segmentId, input, { userId: user.id, via: "m" }),
    });

    if (!result.replayed && result.status >= 200 && result.status < 300 && oldValues) {
      await recordSegmentSave(oldValues, effectiveSegmentRecordValues(oldValues, input));
      await recordSuggestionTelemetry(input.sugg);
    }

    return mobileJson(result.payload, result.status, {
      ...(result.replayed ? { "Idempotency-Replayed": "true" } : {}),
    });
  } catch (err) {
    return mobileError(err);
  }
}
