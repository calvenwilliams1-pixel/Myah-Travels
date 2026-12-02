import { NextRequest } from "next/server";
import { MobileApiError } from "@/lib/mobile-api";
import {
  hashWallUpload,
  purgeExpiredPortalItemTombstones,
  uploadWallItemComposite,
} from "@/lib/mobile-api/wall-upload";
import { withIdempotencyClaim } from "@/lib/mobile-api/idempotency-claim";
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
 * a retried upload replays instead of duplicating. Claim-first
 * (Risky fix #11): concurrent same-key uploads execute exactly once.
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

    const result = await withIdempotencyClaim({
      key,
      endpoint,
      userId: user.id,
      requestHash,
      execute: () =>
        uploadWallItemComposite({
          portalId,
          file,
          bytes,
          title: typeof title === "string" ? title : undefined,
          description: typeof description === "string" ? description : undefined,
          displayMode,
          acknowledgeNotId,
        }),
    });

    if (!result.replayed) {
      purgeExpiredPortalItemTombstones().catch(() => {});
    }
    return mobileJson(result.payload, result.status, {
      ...(result.replayed ? { "Idempotency-Replayed": "true" } : {}),
    });
  } catch (err) {
    return mobileError(err);
  }
}
