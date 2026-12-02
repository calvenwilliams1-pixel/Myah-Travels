import { NextRequest } from "next/server";
import { MobileApiError } from "@/lib/mobile-api";
import {
  hashUpload,
  purgeExpiredDocumentTombstones,
  uploadDocumentComposite,
} from "@/lib/mobile-api/documents";
import { withIdempotencyClaim } from "@/lib/mobile-api/idempotency-claim";
import {
  checkOrigin,
  mobileError,
  mobileJson,
  requireIdempotencyKey,
  requireMobileAuth,
} from "@/lib/mobile-api/http";

export const dynamic = "force-dynamic";

/**
 * Upload a document (multipart). The one documented carve-out from
 * JSON-only /api/m writes: the idempotency hash covers the file
 * bytes + portal + filename, so a retried upload replays instead of
 * duplicating. Claim-first (Risky fix #11): concurrent same-key
 * uploads execute exactly once.
 */
export async function POST(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    checkOrigin(req);
    const user = await requireMobileAuth();
    const key = requireIdempotencyKey(req);
    const portalId = Number(params.id);
    const endpoint = `POST /api/m/portals/${portalId}/documents`;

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
      userId: user.id,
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
    return mobileJson(result.payload, result.status, {
      ...(result.replayed ? { "Idempotency-Replayed": "true" } : {}),
    });
  } catch (err) {
    return mobileError(err);
  }
}
