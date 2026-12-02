import { NextRequest } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { idempotencyKeys } from "@/drizzle/schema";
import { MobileApiError, withIdempotency } from "@/lib/mobile-api";
import {
  checkJsonContentType,
  checkOrigin,
  mobileError,
  mobileJson,
  requireIdempotencyKey,
  requireMobileAuth,
} from "@/lib/mobile-api/http";
import {
  LIBRARY_CATEGORIES,
  createLibraryFileItem,
  createLibraryTextItemComposite,
  hashLibraryUpload,
  listLibraryForMobile,
  parseCreateLibraryText,
} from "@/lib/mobile-api/library";
import type { LibraryCategory } from "@/lib/content-library";

export const dynamic = "force-dynamic";

/** All saved guides & files (≤300) with trip-usage counts. */
export async function GET() {
  try {
    await requireMobileAuth();
    const result = await listLibraryForMobile();
    return mobileJson(result);
  } catch (err) {
    return mobileError(err);
  }
}

/**
 * Create a saved item. JSON body = a written note; multipart = a
 * file upload (single-step: file + fields in one request, the
 * Idempotency-Key makes upload-retry safe — same carve-out as the
 * wall upload).
 */
export async function POST(req: NextRequest) {
  try {
    checkOrigin(req);
    const user = await requireMobileAuth();
    const key = requireIdempotencyKey(req);
    const contentType = req.headers.get("content-type") ?? "";

    if (contentType.toLowerCase().startsWith("multipart/form-data")) {
      const endpoint = "POST /api/m/library (file)";
      const form = await req.formData().catch(() => null);
      const file = form?.get("file");
      if (!form || !(file instanceof File)) {
        throw new MobileApiError(422, "validation_failed", "Pick a photo or PDF first.");
      }
      const titleRaw = form.get("title");
      const descriptionRaw = form.get("description");
      const categoryRaw = form.get("category");
      const title = typeof titleRaw === "string" ? titleRaw : "";
      const category =
        typeof categoryRaw === "string" &&
        (LIBRARY_CATEGORIES as readonly string[]).includes(categoryRaw)
          ? (categoryRaw as LibraryCategory)
          : undefined;

      const bytes = Buffer.from(await file.arrayBuffer());
      const requestHash = hashLibraryUpload(bytes, title, category ?? "");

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

      const result = await createLibraryFileItem({
        file,
        bytes,
        title,
        description: typeof descriptionRaw === "string" ? descriptionRaw : undefined,
        category,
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
      return mobileJson(result.payload, result.status);
    }

    checkJsonContentType(req);
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      throw new MobileApiError(400, "bad_request", "Something went wrong. Please try again.");
    }
    const input = parseCreateLibraryText(body);

    const result = withIdempotency({
      key,
      endpoint: "POST /api/m/library",
      userId: user.id,
      body: input,
      execute: (tx) => createLibraryTextItemComposite(tx, input),
    });

    return mobileJson(result.payload, result.status, {
      ...(result.replayed ? { "Idempotency-Replayed": "true" } : {}),
    });
  } catch (err) {
    return mobileError(err);
  }
}
