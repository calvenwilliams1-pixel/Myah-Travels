import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getCurrentUser } from "@/lib/auth";
import {
  validatePortalSession,
  isPortalSessionCookieName,
  portalSessionCookieName,
  LEGACY_PORTAL_SESSION_COOKIE,
} from "@/lib/portal";
import { clearOfflineReady, recordOfflineReady } from "@/lib/tracking";

/**
 * Offline-ready beacon from the client portal (per-portal offline
 * PWA, 2026-12-01): the member's device reports its portal cache
 * is verified complete, optionally naming the itinerary revision
 * it holds. Identity comes from the portal session cookie only —
 * the body never names a member. Admin sessions never stamp:
 * Myah previewing a client link must not mark a client ready.
 * Always answers 204; a tracking failure must never surface to
 * the client. Mirrors /api/portal/track-view.
 *
 * Portal binding (bug-hunt pwa R4): the beacon names the portal
 * whose cache verified (`portalId`), and only a session FOR THAT
 * portal may stamp it. The old route stamped whichever portal
 * cookie iterated first, so a two-trip client's "trip B saved"
 * report could mark trip A ready (and dropped B's revision sync).
 * validatePortalSession still gates every candidate, so banned,
 * removed (fix #32) and expired sessions never stamp. A pre-fix
 * cached client that sends no portalId stamps only when its valid
 * sessions span exactly one portal — unambiguous — and otherwise
 * stamps nothing rather than guessing.
 *
 * Removal report (bug-hunt pwa R11): a body of
 * `{ portalId, offlineReady: false }` means the member removed
 * the trip from this device — clear that member's stamp for the
 * named portal instead of stamping, under the exact same session
 * binding. No new endpoint: the beacon already carries the
 * identity and portal binding this needs. Anything other than
 * the literal `false` keeps the stamp behaviour.
 */
export async function POST(req: NextRequest) {
  try {
    const admin = await getCurrentUser();
    if (admin) return new NextResponse(null, { status: 204 });

    // The body is optional (a bare stamp is valid); anything
    // unparseable or mistyped is ignored, never an error.
    let body: {
      portalId?: unknown;
      itineraryId?: unknown;
      revision?: unknown;
      offlineReady?: unknown;
    } = {};
    try {
      body = await req.json();
    } catch {
      body = {};
    }
    const claimedPortalId =
      typeof body.portalId === "number" &&
      Number.isInteger(body.portalId) &&
      body.portalId > 0
        ? body.portalId
        : undefined;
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
    const valid: {
      cookieName: string;
      session: NonNullable<Awaited<ReturnType<typeof validatePortalSession>>>;
    }[] = [];
    for (const cookie of cookieStore.getAll()) {
      if (
        !isPortalSessionCookieName(cookie.name) &&
        cookie.name !== LEGACY_PORTAL_SESSION_COOKIE
      ) {
        continue;
      }
      if (!cookie.value) continue;
      const session = await validatePortalSession(cookie.value);
      if (session) valid.push({ cookieName: cookie.name, session });
    }

    let target: (typeof valid)[number]["session"] | undefined;
    if (claimedPortalId !== undefined) {
      // Bound: only this portal's own session may stamp. Prefer the
      // per-portal cookie over a legacy cookie for the same portal.
      const ownCookie = portalSessionCookieName(claimedPortalId);
      target =
        valid.find(
          (v) =>
            v.cookieName === ownCookie && v.session.portalId === claimedPortalId
        )?.session ??
        valid.find((v) => v.session.portalId === claimedPortalId)?.session;
    } else {
      // Legacy (pre-binding) client: stamp only when there is
      // exactly one portal it could mean.
      const distinctPortalIds = [...new Set(valid.map((v) => v.session.portalId))];
      if (distinctPortalIds.length === 1) target = valid[0].session;
    }

    if (target) {
      if (body.offlineReady === false) {
        // Removed from this device (pwa R11): clear, don't stamp.
        await clearOfflineReady({
          portalId: target.portalId,
          memberId: target.memberId,
        });
      } else {
        await recordOfflineReady({
          portalId: target.portalId,
          memberId: target.memberId,
          itineraryId,
          revision,
        });
      }
    }
  } catch {
    // Tracking is best-effort; never break the client's page.
  }
  return new NextResponse(null, { status: 204 });
}
