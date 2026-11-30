import { NextRequest } from "next/server";
import { withIdempotency } from "@/lib/mobile-api";
import {
  checkOrigin,
  mobileError,
  mobileJson,
  requireIdempotencyKey,
  requireMobileAuth,
} from "@/lib/mobile-api/http";
import { restoreNotepadComposite } from "@/lib/mobile-api/portals";

export const dynamic = "force-dynamic";

/** Bring back a note deleted from the phone (Undo). */
export async function POST(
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
      endpoint: `POST /api/m/portals/${portalId}/notepad/${entryId}/restore`,
      userId: user.id,
      body: {},
      execute: (tx) => restoreNotepadComposite(tx, portalId, entryId),
    });

    return mobileJson(result.payload, result.status, {
      ...(result.replayed ? { "Idempotency-Replayed": "true" } : {}),
    });
  } catch (err) {
    return mobileError(err);
  }
}
