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
import { PhotoError, processItineraryPhoto } from "@/lib/itinerary-photos";
import { isPhotoCategory } from "@/lib/itinerary-photos-shared";

export const dynamic = "force-dynamic";

/**
 * Upload one segment/stay photo from the phone (multipart, field
 * "file"). Same multipart carve-out as documents: the idempotency
 * hash covers the file bytes + filename + library context (kind /
 * label), so a retried upload replays instead of duplicating.
 * Claim-first (Risky fix #11): concurrent same-key uploads
 * execute exactly once. Returns the stored relative path; the
 * sheet persists it via the normal segment/stay save.
 */
export async function POST(req: NextRequest) {
  try {
    checkOrigin(req);
    const user = await requireMobileAuth();
    const key = requireIdempotencyKey(req);
    const endpoint = "POST /api/m/itinerary-photos";

    const form = await req.formData().catch(() => null);
    const file = form?.get("file");
    if (!form || !(file instanceof File)) {
      throw new MobileApiError(422, "validation_failed", "Pick a photo first.");
    }
    const kind = form.get("kind");
    const label = form.get("label");
    // Explicit library category (media build v1.2): validated
    // here, bypasses the kind mapping downstream. Absent = the
    // kind mapping decides, exactly as before.
    const categoryRaw = form.get("category");
    const category =
      typeof categoryRaw === "string" && categoryRaw !== "" ? categoryRaw : null;
    if (category !== null && !isPhotoCategory(category)) {
      throw new MobileApiError(
        422,
        "validation_failed",
        "Pick one of the photo groups."
      );
    }

    const bytes = Buffer.from(await file.arrayBuffer());
    const requestHash = createHash("sha256")
      .update(bytes)
      .update(file.name)
      .update(typeof kind === "string" ? kind : "")
      .update(typeof label === "string" ? label : "")
      .update(category ?? "")
      .digest("hex");

    const result = await withIdempotencyClaim({
      key,
      endpoint,
      userId: user.id,
      requestHash,
      execute: async () => {
        try {
          const payload = await processItineraryPhoto(bytes, file.name, {
            kind,
            label,
            category: category ?? undefined,
          });
          return { status: 201, payload };
        } catch (err) {
          if (err instanceof PhotoError) {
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
