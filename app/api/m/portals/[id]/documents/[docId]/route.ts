import { NextRequest } from "next/server";
import { deleteDocumentComposite } from "@/lib/mobile-api/documents";
import { withIdempotencyAsync } from "@/lib/mobile-api/people";
import {
  checkOrigin,
  mobileError,
  mobileJson,
  requireIdempotencyKey,
  requireMobileAuth,
} from "@/lib/mobile-api/http";

export const dynamic = "force-dynamic";

/** Remove a document (soft-delete + tombstone; file unlinked on expiry). */
export async function DELETE(
  req: NextRequest,
  { params }: { params: { id: string; docId: string } }
) {
  try {
    checkOrigin(req);
    const user = await requireMobileAuth();
    const key = requireIdempotencyKey(req);
    const portalId = Number(params.id);
    const documentId = Number(params.docId);

    const result = await withIdempotencyAsync({
      key,
      endpoint: `DELETE /api/m/portals/${portalId}/documents/${documentId}`,
      userId: user.id,
      body: {},
      execute: () => deleteDocumentComposite(portalId, documentId),
    });

    return mobileJson(result.payload, result.status, {
      ...(result.replayed ? { "Idempotency-Replayed": "true" } : {}),
    });
  } catch (err) {
    return mobileError(err);
  }
}
