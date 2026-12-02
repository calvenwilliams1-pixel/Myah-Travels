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
import { LogoError, processLogoUpload } from "@/lib/settings/logo-upload";

export const dynamic = "force-dynamic";

/**
 * Upload a site logo from the phone (multipart, field "file").
 * Same multipart carve-out as itinerary photos: the idempotency
 * hash covers the file bytes + filename, so a retried upload
 * replays instead of duplicating. The upload only stores the
 * file + media row — it never sets the logo_path setting (the
 * logo group PATCH does, with its baseHash guard).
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
      result = await processLogoUpload(bytes, file.name);
    } catch (err) {
      if (err instanceof LogoError) {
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
