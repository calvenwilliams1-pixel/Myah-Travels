import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getCurrentUser } from "@/lib/auth";
import {
  validatePortalSession,
  isPortalSessionCookieName,
  LEGACY_PORTAL_SESSION_COOKIE,
} from "@/lib/portal";
import { recordOfflineReady } from "@/lib/tracking";

/**
 * Offline-ready beacon from the client portal (per-portal offline
 * PWA, 2026-12-01): the member's device reports its portal cache
 * is verified complete, optionally naming the itinerary revision
 * it holds. Identity comes from the portal session cookie only —
 * the body never names a member. Admin sessions never stamp:
 * Myah previewing a client link must not mark a client ready.
 * Always answers 204; a tracking failure must never surface to
 * the client. Mirrors /api/portal/track-view.
 */
export async function POST(req: NextRequest) {
  try {
    const admin = await getCurrentUser();
    if (admin) return new NextResponse(null, { status: 204 });

    // The body is optional (a bare stamp is valid); anything
    // unparseable or mistyped is ignored, never an error.
    let body: { itineraryId?: unknown; revision?: unknown } = {};
    try {
      body = await req.json();
    } catch {
      body = {};
    }
    const itineraryId =
      typeof body.itineraryId === "number" &&
      Number.isInteger(body.itineraryId) &&
      body.itineraryId > 0
        ? body.itineraryId
        : undefined;
    const revision =
      typeof body.revision === "number" &&
      Number.isInteger(body.revision) &&
      body.revision >= 0
        ? body.revision
        : undefined;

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
      const recorded = await recordOfflineReady({
        portalId: session.portalId,
        memberId: session.memberId,
        itineraryId,
        revision,
      });
      if (recorded) break;
    }
  } catch {
    // Tracking is best-effort; never break the client's page.
  }
  return new NextResponse(null, { status: 204 });
}
