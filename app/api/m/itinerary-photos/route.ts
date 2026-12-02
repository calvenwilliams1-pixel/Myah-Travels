import { NextRequest } from "next/server";
import { createHash } from "crypto";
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
import { PhotoError, processItineraryPhoto } from "@/lib/itinerary-photos";
import { isPhotoCategory } from "@/lib/itinerary-photos-shared";

export const dynamic = "force-dynamic";

/**
 * Upload one segment/stay photo from the phone (multipart, field
 * "file"). Same multipart carve-out as documents: the idempotency
 * hash covers the file bytes + filename + library context (kind /
 * label), so a retried upload replays instead of duplicating.
 * Returns the stored relative path; the sheet persists it via the
 * normal segment/stay save.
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

    let result;
    try {
      result = await processItineraryPhoto(bytes, file.name, {
        kind,
        label,
        category: category ?? undefined,
      });
    } catch (err) {
      if (err instanceof PhotoError) {
        throw new MobileApiError(err.status, "validation_failed", err.message);
      }
      throw err;
    }

    await db
      .insert(idempotencyKeys)
      .values({
        key,
        endpoint,
        requestHash,
        userId: user.id,
        responseJson: JSON.stringify(result),
        status: 201,
      })
      .onConflictDoNothing();

    return mobileJson(result, 201);
  } catch (err) {
    return mobileError(err);
  }
}
