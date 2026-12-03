import { NextRequest } from "next/server";
import { MobileApiError } from "@/lib/mobile-api";
import { withIdempotencyAsync } from "@/lib/mobile-api/people";
import {
  createSectionComposite,
  listSectionsForMobile,
  parseCreateSection,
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

/** Sections for a trip (base cities, dates, timezone, theme). */
export async function GET(
  _req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    await requireMobileAuth();
    const sections = await listSectionsForMobile(Number(params.id));
    return mobileJson({ sections });
  } catch (err) {
    return mobileError(err);
  }
}

/** Add a section to a trip. */
export async function POST(
  req: NextRequest,
  { params }: { params: { id: string } }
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
    const input = parseCreateSection(body);
    const itineraryId = Number(params.id);

    const result = await withIdempotencyAsync({
      key,
      endpoint: `POST /api/m/itineraries/${itineraryId}/sections`,
      userId: user.id,
      body: input,
      execute: () => createSectionComposite(itineraryId, input, { userId: user.id, via: "m" }),
    });

    // Suggestion memory: change-only, allowlisted (title/base city
    // only), recorded after the write and never on replay.
    if (!result.replayed && result.status >= 200 && result.status < 300) {
      await recordSectionSave(null, {
        title: input.title,
        baseCity: input.baseCity ?? null,
      });
      await recordSuggestionTelemetry(input.sugg);
    }

    return mobileJson(result.payload, result.status, {
      ...(result.replayed ? { "Idempotency-Replayed": "true" } : {}),
    });
  } catch (err) {
    return mobileError(err);
  }
}
