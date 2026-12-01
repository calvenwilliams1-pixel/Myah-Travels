import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { deleteDocumentComposite } from "@/lib/mobile-api/documents";
import { withIdempotencyAsync } from "@/lib/mobile-api/people";
import { portalApiError, requireDesktopIdempotencyKey } from "@/lib/portal/api-errors";

export const dynamic = "force-dynamic";

/** Remove a document (soft-delete + tombstone; file unlinked on expiry). */
export async function DELETE(
  req: NextRequest,
  { params }: { params: { id: string; docId: string } }
) {
  try {
    const user = await requireAuth();
    const key = requireDesktopIdempotencyKey(req);
    const portalId = Number(params.id);
    const documentId = Number(params.docId);

    const result = await withIdempotencyAsync({
      key,
      endpoint: `DELETE /api/portal/${portalId}/documents/${documentId}`,
      userId: Number(user.id),
      body: {},
      execute: () => deleteDocumentComposite(portalId, documentId),
    });

    return NextResponse.json(result.payload, {
      status: result.status,
      headers: result.replayed ? { "Idempotency-Replayed": "true" } : undefined,
    });
  } catch (e) {
    return portalApiError(e);
  }
}
