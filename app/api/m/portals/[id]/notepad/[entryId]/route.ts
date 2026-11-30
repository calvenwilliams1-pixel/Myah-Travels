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
  deleteNotepadComposite,
  parsePatchNotepad,
  patchNotepadComposite,
  preparePersonLinksJson,
} from "@/lib/mobile-api/portals";

export const dynamic = "force-dynamic";

/** Edit a note (expectedUpdatedAt-checked). */
export async function PATCH(
  req: NextRequest,
  { params }: { params: { id: string; entryId: string } }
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
    const input = parsePatchNotepad(body);
    const portalId = Number(params.id);
    const entryId = Number(params.entryId);
    const personLinksJson =
      input.tags !== undefined
        ? await preparePersonLinksJson(portalId, input.tags)
        : undefined;

    const result = withIdempotency({
      key,
      endpoint: `PATCH /api/m/portals/${portalId}/notepad/${entryId}`,
      userId: user.id,
      body: input,
      execute: (tx) =>
        patchNotepadComposite(tx, portalId, entryId, input, personLinksJson),
    });

    return mobileJson(result.payload, result.status, {
      ...(result.replayed ? { "Idempotency-Replayed": "true" } : {}),
    });
  } catch (err) {
    return mobileError(err);
  }
}

/** Soft-delete a note; the phone offers Undo (POST .../restore). */
export async function DELETE(
  req: NextRequest,
  { params }: { params: { id: string; entryId: string } }
) {
  try {
    checkOrigin(req);
    const user = await requireMobileAuth();
    const key = requireIdempotencyKey(req);
    const portalId = Number(params.id);
    const entryId = Number(params.entryId);

    const result = withIdempotency({
      key,
      endpoint: `DELETE /api/m/portals/${portalId}/notepad/${entryId}`,
      userId: user.id,
      body: {},
      execute: (tx) => deleteNotepadComposite(tx, portalId, entryId),
    });

    return mobileJson(result.payload, result.status, {
      ...(result.replayed ? { "Idempotency-Replayed": "true" } : {}),
    });
  } catch (err) {
    return mobileError(err);
  }
}
