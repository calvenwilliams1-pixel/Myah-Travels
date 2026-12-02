import { NextRequest } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { idempotencyKeys } from "@/drizzle/schema";
import { MobileApiError } from "@/lib/mobile-api";
import {
  hashUpload,
  purgeExpiredDocumentTombstones,
  uploadDocumentComposite,
} from "@/lib/mobile-api/documents";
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
 * duplicating.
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

    const existing = await db
      .select()
      .from(idempotencyKeys)
      .where(and(
        eq(idempotencyKeys.key, key),
        eq(idempotencyKeys.endpoint, endpoint),
        eq(idempotencyKeys.userId, user.id)
      ))
      .limit(1);
    if (existing.length > 0) {
      if (existing[0].requestHash !== requestHash) {
        throw new MobileApiError(
          409,
          "idempotency_conflict",
          "Something went wrong saving. Please try again."
        );
      }
      return mobileJson(
        existing[0].responseJson ? JSON.parse(existing[0].responseJson) : null,
        existing[0].status ?? 201,
        { "Idempotency-Replayed": "true" }
      );
    }

    const result = await uploadDocumentComposite({
      portalId,
      file,
      title: typeof title === "string" ? title : undefined,
      acknowledgeNotId,
    });

    if (result.status >= 200 && result.status < 300) {
      await db
        .insert(idempotencyKeys)
        .values({
          key,
          endpoint,
          requestHash,
          userId: user.id,
          responseJson: JSON.stringify(result.payload),
          status: result.status,
        })
        .onConflictDoNothing();
    }
    purgeExpiredDocumentTombstones().catch(() => {});
    return mobileJson(result.payload, result.status);
  } catch (err) {
    return mobileError(err);
  }
}
