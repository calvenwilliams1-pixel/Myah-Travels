import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { requireAuth } from "@/lib/auth";
import { db } from "@/lib/db";
import { idempotencyKeys, portalItems } from "@/drizzle/schema";
import { MobileApiError } from "@/lib/mobile-api";
import {
  hashWallUpload,
  purgeExpiredPortalItemTombstones,
  uploadWallItemComposite,
} from "@/lib/mobile-api/wall-upload";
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

    const existing = await db
      .select()
      .from(idempotencyKeys)
      .where(and(
        eq(idempotencyKeys.key, key),
        eq(idempotencyKeys.endpoint, endpoint),
        eq(idempotencyKeys.userId, Number(user.id))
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
      return NextResponse.json(
        existing[0].responseJson ? JSON.parse(existing[0].responseJson) : null,
        {
          status: existing[0].status ?? 201,
          headers: { "Idempotency-Replayed": "true" },
        }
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

    // Desktop keeps its category picker; the phone has none. Apply it
    // to the row the composite just created.
    const itemId = (result.payload as { item?: { id?: number } }).item?.id;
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

    if (result.status >= 200 && result.status < 300) {
      await db
        .insert(idempotencyKeys)
        .values({
          key,
          endpoint,
          requestHash,
          userId: Number(user.id),
          responseJson: JSON.stringify(result.payload),
          status: result.status,
        })
        .onConflictDoNothing();
    }
    purgeExpiredPortalItemTombstones().catch(() => {});
    return NextResponse.json(result.payload, { status: result.status });
  } catch (e) {
    return portalApiError(e);
  }
}
