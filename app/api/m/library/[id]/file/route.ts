import { NextRequest } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { idempotencyKeys } from "@/drizzle/schema";
import { MobileApiError } from "@/lib/mobile-api";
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
        existing[0].status ?? 200,
        { "Idempotency-Replayed": "true" }
      );
    }

    const result = await replaceLibraryFileItem({ id, file, bytes });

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
    return mobileJson(result.payload, result.status);
  } catch (err) {
    return mobileError(err);
  }
}
