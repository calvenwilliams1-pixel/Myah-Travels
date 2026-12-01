import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import {
  getPortalBySlug,
  getPortalSessionState,
  portalSessionCookieName,
  LEGACY_PORTAL_SESSION_COOKIE,
} from "@/lib/portal";
import { buildPortalManifest, resolvePortalPackInfo } from "@/lib/portal/manifest";

/**
 * Per-portal PWA manifest (offline PWA build, 2026-12-01).
 *
 * Session-gated exactly like the portal pages — and deliberately
 * 404 (not 401) for every failure, so the route never confirms a
 * portal exists to someone without a live session. The promo
 * portal gets no manifest: it is excluded from install.
 */

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  { params }: { params: { portalSlug: string } }
) {
  const portal = await getPortalBySlug(params.portalSlug);
  if (!portal || portal.isPromo) {
    return new NextResponse(null, { status: 404 });
  }

  const cookieStore = await cookies();
  const sessionId =
    cookieStore.get(portalSessionCookieName(portal.id))?.value ??
    cookieStore.get(LEGACY_PORTAL_SESSION_COOKIE)?.value;

  const { state } = await getPortalSessionState(sessionId, portal);
  if (state !== "ok") {
    return new NextResponse(null, { status: 404 });
  }

  const { packInfo, colours } = await resolvePortalPackInfo(portal);
  const manifest = buildPortalManifest(portal, packInfo, colours);

  return new NextResponse(JSON.stringify(manifest), {
    headers: {
      "Content-Type": "application/manifest+json",
      "Cache-Control": "private, no-store",
    },
  });
}
