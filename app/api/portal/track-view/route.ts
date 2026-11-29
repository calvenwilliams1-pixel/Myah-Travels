import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getCurrentUser } from "@/lib/auth";
import {
  validatePortalSession,
  isPortalSessionCookieName,
  LEGACY_PORTAL_SESSION_COOKIE,
} from "@/lib/portal";
import { recordView, type TrackedItemKind } from "@/lib/tracking";

const KINDS: TrackedItemKind[] = ["document", "itinerary", "wall"];

/**
 * View beacon from the client portal (wall visits, itinerary opens,
 * document viewer opens). Identity comes from the portal session
 * cookie only — the body never names a member. Admin sessions never
 * stamp: Myah previewing a client link must not pollute her own
 * client read counts. Always answers 204; a tracking failure must
 * never surface to the client.
 */
export async function POST(req: NextRequest) {
  try {
    const admin = await getCurrentUser();
    if (admin) return new NextResponse(null, { status: 204 });

    let body: { itemKind?: unknown; itemId?: unknown };
    try {
      body = await req.json();
    } catch {
      return new NextResponse(null, { status: 204 });
    }
    const itemKind = body.itemKind;
    const itemId = body.itemId;
    if (
      typeof itemKind !== "string" ||
      !KINDS.includes(itemKind as TrackedItemKind) ||
      typeof itemId !== "number" ||
      !Number.isInteger(itemId) ||
      itemId <= 0
    ) {
      return new NextResponse(null, { status: 204 });
    }

    const cookieStore = await cookies();
    for (const cookie of cookieStore.getAll()) {
      if (
        !isPortalSessionCookieName(cookie.name) &&
        cookie.name !== LEGACY_PORTAL_SESSION_COOKIE
      ) {
        continue;
      }
      if (!cookie.value) continue;
      const session = await validatePortalSession(cookie.value);
      if (!session) continue;
      const recorded = await recordView({
        portalId: session.portalId,
        memberId: session.memberId,
        itemKind: itemKind as TrackedItemKind,
        itemId,
      });
      if (recorded) break;
    }
  } catch {
    // Tracking is best-effort; never break the client's page.
  }
  return new NextResponse(null, { status: 204 });
}
