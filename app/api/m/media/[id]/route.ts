import { NextRequest } from "next/server";
import { MobileApiError, withIdempotency } from "@/lib/mobile-api";
import {
  checkJsonContentType,
  checkOrigin,
  mobileError,
  mobileJson,
  requireIdempotencyKey,
  requireMobileAuth,
} from "@/lib/mobile-api/http";
import {
  getMediaWithUsage,
  parsePatchMedia,
  patchMediaComposite,
} from "@/lib/mobile-api/media";

export const dynamic = "force-dynamic";

// PATCH rate limit: instant per-control saves (chip taps, label
// blur) can come quickly, but 60/minute per session is far above
// human tapping speed.
const patchHits = new Map<number, number[]>();
function checkPatchRateLimit(userId: number): void {
  const now = Date.now();
  const hits = (patchHits.get(userId) ?? []).filter((t) => now - t < 60_000);
  if (hits.length >= 60) {
    throw new MobileApiError(
      429,
      "rate_limited",
      "Too many saves in a row. Wait a moment and try again."
    );
  }
  hits.push(now);
  patchHits.set(userId, hits);
}

/**
 * Detail + usage for one saved photo (v1.1). Read-only, so mobile
 * auth only (no origin check / idempotency key) — same as the
 * list route. Usage = the full reference graph: what still shows
 * this photo if it gets hidden.
 */
export async function GET(
  _req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    await requireMobileAuth();
    const id = Number(params.id);
    if (!Number.isInteger(id) || id <= 0) {
      throw new MobileApiError(404, "media_not_found", "That photo is gone.");
    }
    return mobileJson(await getMediaWithUsage(id));
  } catch (err) {
    return mobileError(err);
  }
}

/**
 * Edit one saved photo (label, group, alt, hidden). Field-level,
 * last-write-wins. Scope-guarded to itinerary-photos rows inside
 * the composite (404 otherwise, hidden rows included).
 */
export async function PATCH(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    checkOrigin(req);
    const user = await requireMobileAuth();
    const key = requireIdempotencyKey(req);
    checkJsonContentType(req);

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      throw new MobileApiError(400, "bad_request", "Something went wrong. Please try again.");
    }
    const input = parsePatchMedia(body);
    const id = Number(params.id);
    if (!Number.isInteger(id) || id <= 0) {
      throw new MobileApiError(404, "media_not_found", "That photo is gone.");
    }
    checkPatchRateLimit(user.id);

    const result = withIdempotency({
      key,
      endpoint: `PATCH /api/m/media/${id}`,
      userId: user.id,
      body: input,
      execute: (tx) => patchMediaComposite(tx, id, input, user.id),
    });

    return mobileJson(result.payload, result.status, {
      ...(result.replayed ? { "Idempotency-Replayed": "true" } : {}),
    });
  } catch (err) {
    return mobileError(err);
  }
}
