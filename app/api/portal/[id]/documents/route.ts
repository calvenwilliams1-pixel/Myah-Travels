import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { MobileApiError } from "@/lib/mobile-api";
import {
  hashUpload,
  listRemovedDocumentsForPortal,
  purgeExpiredDocumentTombstones,
  uploadDocumentComposite,
} from "@/lib/mobile-api/documents";
import { withIdempotencyClaim } from "@/lib/mobile-api/idempotency-claim";
import { getPortalById, getPortalDocuments } from "@/lib/portal";
import { portalApiError, requireDesktopIdempotencyKey } from "@/lib/portal/api-errors";

export const dynamic = "force-dynamic";

/**
 * Desktop private documents (parity pass, 2026-12-01): the same
 * composites the phone uses. These are confirmations/vouchers only
 * travellers on the trip can open — never shown on the wall.
 */
export async function GET(
  _req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    await requireAuth();
    const portalId = Number(params.id);
    const portal = await getPortalById(portalId);
    if (!portal || portal.deletedAt) {
      return NextResponse.json({ error: "That trip portal is gone." }, { status: 404 });
    }
    const [documents, removed] = await Promise.all([
      getPortalDocuments(portalId),
      listRemovedDocumentsForPortal(portalId),
    ]);
    return NextResponse.json({
      documents: documents.map((d) => ({
        id: d.id,
        title: d.title,
        fileName: d.fileName,
        fileType: d.fileType,
        filePath: d.filePath,
        uploadedAt: d.uploadedAt,
      })),
      removed,
    });
  } catch (e) {
    return portalApiError(e);
  }
}

/**
 * Upload a document (multipart); idempotency hash covers the bytes.
 * Claim-first (Risky fix #11): concurrent same-key uploads execute
 * exactly once.
 */
export async function POST(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const user = await requireAuth();
    const key = requireDesktopIdempotencyKey(req);
    const portalId = Number(params.id);
    const endpoint = `POST /api/portal/${portalId}/documents`;

    const form = await req.formData().catch(() => null);
    const file = form?.get("file");
    if (!form || !(file instanceof File)) {
      throw new MobileApiError(422, "validation_failed", "Pick a photo or PDF first.");
    }
    const title = form.get("title");
    const acknowledgeNotId = form.get("acknowledgeNotId") === "true";

    const bytes = Buffer.from(await file.arrayBuffer());
    const requestHash = hashUpload(bytes, portalId, file.name);

    const result = await withIdempotencyClaim({
      key,
      endpoint,
      userId: Number(user.id),
      requestHash,
      execute: () =>
        uploadDocumentComposite({
          portalId,
          file,
          title: typeof title === "string" ? title : undefined,
          acknowledgeNotId,
        }),
    });

    if (!result.replayed) {
      purgeExpiredDocumentTombstones().catch(() => {});
    }
    return NextResponse.json(result.payload, {
      status: result.status,
      ...(result.replayed ? { headers: { "Idempotency-Replayed": "true" } } : {}),
    });
  } catch (e) {
    return portalApiError(e);
  }
}
