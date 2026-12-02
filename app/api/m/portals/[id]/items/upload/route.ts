import { NextRequest } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { idempotencyKeys } from "@/drizzle/schema";
import { MobileApiError } from "@/lib/mobile-api";
import {
  hashWallUpload,
  purgeExpiredPortalItemTombstones,
  uploadWallItemComposite,
} from "@/lib/mobile-api/wall-upload";
import {
  checkOrigin,
  mobileError,
  mobileJson,
  requireIdempotencyKey,
  requireMobileAuth,
} from "@/lib/mobile-api/http";
import type { DisplayMode } from "@/lib/portal-items/display-mode";

export const dynamic = "force-dynamic";

/**
 * "Add to wall" upload (multipart). Same carve-out as documents:
 * the idempotency hash covers the file bytes + portal + title, so
 * a retried upload replays instead of duplicating.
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
    const endpoint = `POST /api/m/portals/${portalId}/items/upload`;

    const form = await req.formData().catch(() => null);
    const file = form?.get("file");
    if (!form || !(file instanceof File)) {
      throw new MobileApiError(422, "validation_failed", "Pick a photo or PDF first.");
    }
    const title = form.get("title");
    const description = form.get("description");
    const displayModeRaw = form.get("displayMode");
    const acknowledgeNotId = form.get("acknowledgeNotId") === "true";
    let displayMode: DisplayMode | undefined;
    if (displayModeRaw === "card" || displayModeRaw === "full") {
      displayMode = displayModeRaw;
    } else if (displayModeRaw !== null) {
      throw new MobileApiError(400, "invalid_display_mode", "Something went wrong. Please try again.");
    }

    const bytes = Buffer.from(await file.arrayBuffer());
    const requestHash = hashWallUpload(
      bytes,
      portalId,
      typeof title === "string" ? title : ""
    );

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

    const result = await uploadWallItemComposite({
      portalId,
      file,
      bytes,
      title: typeof title === "string" ? title : undefined,
      description: typeof description === "string" ? description : undefined,
      displayMode,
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
    purgeExpiredPortalItemTombstones().catch(() => {});
    return mobileJson(result.payload, result.status);
  } catch (err) {
    return mobileError(err);
  }
}
