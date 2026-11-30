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
  deleteLibraryItemComposite,
  getLibraryItemForMobile,
  parsePatchLibraryItem,
  patchLibraryItemComposite,
} from "@/lib/mobile-api/library";

export const dynamic = "force-dynamic";

/** One saved item, full detail (the item sheet reads this). */
export async function GET(
  _req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    await requireMobileAuth();
    const result = await getLibraryItemForMobile(Number(params.id));
    return mobileJson(result);
  } catch (err) {
    return mobileError(err);
  }
}

/** Edit a saved item (field-level; last-write-wins by design). */
export async function PATCH(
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
    const input = parsePatchLibraryItem(body);
    const id = Number(params.id);

    const result = withIdempotency({
      key,
      endpoint: `PATCH /api/m/library/${id}`,
      userId: user.id,
      body: input,
      execute: (tx) => patchLibraryItemComposite(tx, id, input),
    });

    return mobileJson(result.payload, result.status, {
      ...(result.replayed ? { "Idempotency-Replayed": "true" } : {}),
    });
  } catch (err) {
    return mobileError(err);
  }
}

/** Soft-delete a saved item; the phone offers Undo (POST .../restore). */
export async function DELETE(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    checkOrigin(req);
    const user = await requireMobileAuth();
    const key = requireIdempotencyKey(req);
    const id = Number(params.id);

    const result = withIdempotency({
      key,
      endpoint: `DELETE /api/m/library/${id}`,
      userId: user.id,
      body: {},
      execute: (tx) => deleteLibraryItemComposite(tx, id),
    });

    return mobileJson(result.payload, result.status, {
      ...(result.replayed ? { "Idempotency-Replayed": "true" } : {}),
    });
  } catch (err) {
    return mobileError(err);
  }
}
