import { NextRequest } from "next/server";
import { createHash } from "crypto";
import { MobileApiError } from "@/lib/mobile-api";
import { withIdempotencyClaim } from "@/lib/mobile-api/idempotency-claim";
import {
  checkOrigin,
  mobileError,
  mobileJson,
  requireIdempotencyKey,
  requireMobileAuth,
} from "@/lib/mobile-api/http";
import { LogoError, processLogoUpload } from "@/lib/settings/logo-upload";

export const dynamic = "force-dynamic";

/**
 * Upload a site logo from the phone (multipart, field "file").
 * Same multipart carve-out as itinerary photos: the idempotency
 * hash covers the file bytes + filename, so a retried upload
 * replays instead of duplicating. Claim-first (Risky fix #11):
 * concurrent same-key uploads execute exactly once. The upload
 * only stores the file + media row — it never sets the logo_path
 * setting (the logo group PATCH does, with its baseHash guard).
 */
export async function POST(req: NextRequest) {
  try {
    checkOrigin(req);
    const user = await requireMobileAuth();
    const key = requireIdempotencyKey(req);
    const endpoint = "POST /api/m/site-logo";

    const form = await req.formData().catch(() => null);
    const file = form?.get("file");
    if (!form || !(file instanceof File)) {
      throw new MobileApiError(422, "validation_failed", "Pick a logo first.");
    }

    const bytes = Buffer.from(await file.arrayBuffer());
    const requestHash = createHash("sha256")
      .update(bytes)
      .update(file.name)
      .digest("hex");

    const result = await withIdempotencyClaim({
      key,
      endpoint,
      userId: user.id,
      requestHash,
      execute: async () => {
        try {
          const payload = await processLogoUpload(bytes, file.name);
          return { status: 201, payload };
        } catch (err) {
          if (err instanceof LogoError) {
            throw new MobileApiError(err.status, "validation_failed", err.message);
          }
          throw err;
        }
      },
    });

    return mobileJson(result.payload, result.status, {
      ...(result.replayed ? { "Idempotency-Replayed": "true" } : {}),
    });
  } catch (err) {
    return mobileError(err);
  }
}
