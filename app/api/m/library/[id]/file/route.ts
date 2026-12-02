import { NextRequest } from "next/server";
import { MobileApiError } from "@/lib/mobile-api";
import { withIdempotencyClaim } from "@/lib/mobile-api/idempotency-claim";
import {
  checkOrigin,
  mobileError,
  mobileJson,
  requireIdempotencyKey,
  requireMobileAuth,
} from "@/lib/mobile-api/http";
import {
  hashLibraryUpload,
  replaceLibraryFileItem,
} from "@/lib/mobile-api/library";

export const dynamic = "force-dynamic";

/**
 * Replace a saved item's file (multipart, same kind only — a PDF
 * for a PDF, a photo for a photo). Same idempotency carve-out as
 * the wall upload: the hash covers the file bytes + item id.
 * Claim-first (Risky fix #11): concurrent same-key uploads
 * execute exactly once.
 */
export async function POST(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    checkOrigin(req);
    const user = await requireMobileAuth();
    const key = requireIdempotencyKey(req);
    const id = Number(params.id);
    const endpoint = `POST /api/m/library/${id}/file`;

    const form = await req.formData().catch(() => null);
    const file = form?.get("file");
    if (!form || !(file instanceof File)) {
      throw new MobileApiError(422, "validation_failed", "Pick a photo or PDF first.");
    }

    const bytes = Buffer.from(await file.arrayBuffer());
    const requestHash = hashLibraryUpload(bytes, String(id), "");

    const result = await withIdempotencyClaim({
      key,
      endpoint,
      userId: user.id,
      requestHash,
      execute: () => replaceLibraryFileItem({ id, file, bytes }),
    });

    return mobileJson(result.payload, result.status, {
      ...(result.replayed ? { "Idempotency-Replayed": "true" } : {}),
    });
  } catch (err) {
    return mobileError(err);
  }
}
