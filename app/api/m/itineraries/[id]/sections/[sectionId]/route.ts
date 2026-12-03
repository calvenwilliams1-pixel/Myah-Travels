import { NextRequest } from "next/server";
import { MobileApiError } from "@/lib/mobile-api";
import { withIdempotencyAsync } from "@/lib/mobile-api/people";
import {
  deleteSectionComposite,
  effectiveSectionRecordValues,
  parsePatchSection,
  readSectionRecordValues,
  updateSectionComposite,
} from "@/lib/mobile-api/sections";
import { recordSectionSave } from "@/lib/suggestions/record";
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

/** Edit a section (name, base city, dates, timezone, theme). */
export async function PATCH(
  req: NextRequest,
  { params }: { params: { id: string; sectionId: string } }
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
    const input = parsePatchSection(body);
    const itineraryId = Number(params.id);
    const sectionId = Number(params.sectionId);

    const oldValues = await readSectionRecordValues(sectionId);

    const result = await withIdempotencyAsync({
      key,
      endpoint: `PATCH /api/m/itineraries/${itineraryId}/sections/${sectionId}`,
      userId: user.id,
      body: input,
      execute: () => updateSectionComposite(itineraryId, sectionId, input, { userId: user.id, via: "m" }),
    });

    if (!result.replayed && result.status >= 200 && result.status < 300 && oldValues) {
      await recordSectionSave(oldValues, effectiveSectionRecordValues(oldValues, input));
      await recordSuggestionTelemetry(input.sugg);
    }

    return mobileJson(result.payload, result.status, {
      ...(result.replayed ? { "Idempotency-Replayed": "true" } : {}),
    });
  } catch (err) {
    return mobileError(err);
  }
}

/** Delete a section and everything in it (same as desktop). */
export async function DELETE(
  req: NextRequest,
  { params }: { params: { id: string; sectionId: string } }
) {
  try {
    checkOrigin(req);
    const user = await requireMobileAuth();
    const key = requireIdempotencyKey(req);
    const itineraryId = Number(params.id);
    const sectionId = Number(params.sectionId);

    const result = await withIdempotencyAsync({
      key,
      endpoint: `DELETE /api/m/itineraries/${itineraryId}/sections/${sectionId}`,
      userId: user.id,
      body: {},
      execute: () => deleteSectionComposite(itineraryId, sectionId, { userId: user.id, via: "m" }),
    });

    return mobileJson(result.payload, result.status, {
      ...(result.replayed ? { "Idempotency-Replayed": "true" } : {}),
    });
  } catch (err) {
    return mobileError(err);
  }
}
