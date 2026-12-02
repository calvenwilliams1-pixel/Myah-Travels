import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { requireAuth } from "@/lib/auth";
import { db } from "@/lib/db";
import { portalItems } from "@/drizzle/schema";
import { MobileApiError } from "@/lib/mobile-api";
import {
  hashWallUpload,
  purgeExpiredPortalItemTombstones,
  uploadWallItemComposite,
} from "@/lib/mobile-api/wall-upload";
import { withIdempotencyClaim } from "@/lib/mobile-api/idempotency-claim";
import type { DisplayMode } from "@/lib/portal-items/display-mode";
import { portalApiError, requireDesktopIdempotencyKey } from "@/lib/portal/api-errors";

export const dynamic = "force-dynamic";

const CATEGORIES = ["guide", "checklist", "faq", "alert", "document", "other"];

/**
 * Desktop "Add to wall" upload (parity pass, 2026-12-01): the same
 * composite the phone uses — ID-document guard, TXT stored as text
 * content, display mode, office files refused (the desktop modal
 * keeps its legacy path for Word/Excel). The desktop-only category
 * picker is applied to the created row afterwards. Idempotency hash
 * covers file bytes + portal + title, so a retry replays.
 * Claim-first (Risky fix #11): concurrent same-key uploads execute
 * exactly once.
 */
export async function POST(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const user = await requireAuth();
    const key = requireDesktopIdempotencyKey(req);
    const portalId = Number(params.id);
    const endpoint = `POST /api/portal/${portalId}/items/upload`;

    const form = await req.formData().catch(() => null);
    const file = form?.get("file");
    if (!form || !(file instanceof File)) {
      throw new MobileApiError(422, "validation_failed", "Pick a photo or PDF first.");
    }
    const title = form.get("title");
    const description = form.get("description");
    const category = form.get("category");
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
      userId: Number(user.id),
      requestHash,
      execute: async () => {
        const created = await uploadWallItemComposite({
          portalId,
          file,
          bytes,
          title: typeof title === "string" ? title : undefined,
          description: typeof description === "string" ? description : undefined,
          displayMode,
          acknowledgeNotId,
        });
        // Desktop keeps its category picker; the phone has none. Apply it
        // to the row the composite just created.
        const itemId = (created.payload as { item?: { id?: number } }).item?.id;
        if (
          typeof itemId === "number" &&
          typeof category === "string" &&
          CATEGORIES.includes(category)
        ) {
          await db
            .update(portalItems)
            .set({ category })
            .where(eq(portalItems.id, itemId));
        }
        return created;
      },
    });

    if (!result.replayed) {
      purgeExpiredPortalItemTombstones().catch(() => {});
    }
    return NextResponse.json(result.payload, {
      status: result.status,
      ...(result.replayed ? { headers: { "Idempotency-Replayed": "true" } } : {}),
    });
  } catch (e) {
    return portalApiError(e);
  }
}
