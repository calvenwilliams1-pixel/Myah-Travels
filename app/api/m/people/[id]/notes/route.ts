import { NextRequest } from "next/server";
import { MobileApiError } from "@/lib/mobile-api";
import {
  checkJsonContentType,
  checkOrigin,
  mobileError,
  mobileJson,
  requireIdempotencyKey,
  requireMobileAuth,
} from "@/lib/mobile-api/http";
import { withIdempotencyAsync } from "@/lib/mobile-api/people";
import { createPersonNoteForMobile, parseCreateNote } from "@/lib/mobile-api/clients";

export const dynamic = "force-dynamic";

/** Add a note to a client (general, or about one trip via portalId). */
export async function POST(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    checkJsonContentType(req);
    checkOrigin(req);
    const user = await requireMobileAuth();
    const key = requireIdempotencyKey(req);
    const personId = Number(params.id);
    if (!Number.isInteger(personId) || personId <= 0) {
      throw new MobileApiError(404, "not_found", "Client not found.");
    }

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      throw new MobileApiError(400, "bad_request", "Something went wrong. Please try again.");
    }
    const input = parseCreateNote(body);

    const result = await withIdempotencyAsync({
      key,
      endpoint: `POST /api/m/people/${personId}/notes`,
      userId: user.id,
      body: input,
      execute: () => createPersonNoteForMobile(personId, input),
    });

    return mobileJson(result.payload, result.status, {
      ...(result.replayed ? { "Idempotency-Replayed": "true" } : {}),
    });
  } catch (err) {
    return mobileError(err);
  }
}
