import React from "react";
import { cookies } from "next/headers";
import { getPortalSessionState, getPortalBySlug, getPortalNotices, portalSessionCookieName, LEGACY_PORTAL_SESSION_COOKIE } from "@/lib/portal";
import { getPortalItemsWithContent } from "@/lib/portal-items";
import { attachDerivedItems } from "@/lib/itineraries/attach-derived-items";
import { logActivity } from "@/lib/logging";
import PortalWall from "@/components/portal/PortalWall";
import ViewTracker from "@/components/portal/ViewTracker";
import PortalStateRibbon from "@/components/portal/PortalStateRibbon";
import { getAllSettings } from "@/lib/settings";
import { getWording } from "@/lib/wording";
import { darkenHex } from "@/lib/theme";
import { computePurgeDate } from "@/lib/jobs/portal-purge";

export const dynamic = "force-dynamic";

/**
 * Offline-PWA plumbing (2026-12-01): every portal render carries
 * `mct-portal-*` meta tags the portal service worker reads from the
 * fetched HTML — session state (ok|expired|banned|removed|paused),
 * purge date, and whether this portal is installable. The worker
 * only caches state=ok + pwa=1 responses, keeps the cache on
 * expired/paused, and purges on banned/removed. It never purges on
 * the Session Expired page alone (that page also renders with no
 * cookie at all).
 */
function purgeAfterISO(portal: {
  returnDate: string | null;
  keepUntil: string | null;
}): string {
  const d = computePurgeDate(portal);
  if (!d) return "";
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function PortalMetas({
  state,
  portalId,
  slug,
  purgeAfter,
  pwa,
}: {
  state: "ok" | "expired" | "banned" | "removed" | "paused";
  portalId?: number | null;
  slug?: string;
  purgeAfter?: string;
  pwa: boolean;
}) {
  return (
    <>
      <meta name="mct-portal-state" content={state} />
      {portalId != null && (
        <meta name="mct-portal-id" content={String(portalId)} />
      )}
      {slug && <meta name="mct-portal-slug" content={slug} />}
      <meta name="mct-portal-purge-after" content={purgeAfter ?? ""} />
      <meta name="mct-portal-pwa" content={pwa ? "1" : "0"} />
    </>
  );
}

export default async function PortalDashboardPage({ params }: { params: { portalSlug: string } }) {
  const portal = await getPortalBySlug(params.portalSlug);

  const cookieStore = await cookies();
  // Per-portal cookie first; the legacy single cookie is still
  // accepted so this deploy doesn't sign existing clients out.
  const sessionId = portal
    ? cookieStore.get(portalSessionCookieName(portal.id))?.value ??
      cookieStore.get(LEGACY_PORTAL_SESSION_COOKIE)?.value
    : cookieStore.get(LEGACY_PORTAL_SESSION_COOKIE)?.value;

  const { state, session } = await getPortalSessionState(sessionId, portal);

  if (state === "banned" || state === "removed") {
    return <SessionExpired state={state} portal={portal} />;
  }
  if (state !== "ok" || !session) {
    return <SessionExpired state="expired" portal={portal} />;
  }

  if (!portal || portal.id !== session.portalId) {
    return (
      <>
        <PortalMetas state="expired" portalId={portal?.id} slug={params.portalSlug} pwa={false} />
        <div className="min-h-screen flex items-center justify-center px-4">
          <div className="text-center">
            <h1 className="text-2xl font-semibold mb-4">Access Denied</h1>
            <p className="text-gray-600">This portal is no longer accessible.</p>
          </div>
        </div>
      </>
    );
  }

  if (!portal.isActive) {
    return (
      <>
        <PortalMetas
          state="paused"
          portalId={portal.id}
          slug={portal.slug}
          purgeAfter={purgeAfterISO(portal)}
          pwa={!portal.isPromo}
        />
        <div className="min-h-screen flex items-center justify-center px-4">
          <div className="text-center">
            <h1 className="text-2xl font-semibold mb-4">Access Denied</h1>
            <p className="text-gray-600">This portal is no longer accessible.</p>
          </div>
        </div>
      </>
    );
  }

  await logActivity({
    userId: null,
    actionType: "portal_view",
    entityType: "portal",
    entityId: portal.id,
    details: `Portal wall viewed by member ${session.memberId}`,
  });

  const items = await getPortalItemsWithContent(portal.id);
  const notices = await getPortalNotices(portal.id, { includeGlobal: true });
  const itemsWithDerived = await attachDerivedItems(items);

  const settings = await getAllSettings();
  const primary = settings.primary_color || "#4a7c59";
  const brand = { from: primary, to: darkenHex(primary, 0.72) };
  const wording = await getWording();
  const purgeAfter = purgeAfterISO(portal);
  const installable = !portal.isPromo;

  // Precache manifest for the portal service worker: pages + documents
  // (with sizes, for the caps) + itineraries. Photos ride in the page
  // HTML itself (the worker extracts asset URLs per page).
  const itineraryItems = itemsWithDerived.filter(
    (i) => i.itineraryId != null
  );
  const precache = {
    v: 1,
    portalId: portal.id,
    slug: portal.slug,
    purgeAfter,
    departureDate: portal.departureDate,
    pages: [
      `/portal/${portal.slug}`,
      ...itineraryItems.map(
        (i) => `/portal/${portal.slug}/itinerary/${i.itineraryId}`
      ),
    ],
    documents: itemsWithDerived
      .filter((i) => i.resolvedFilePath)
      .map((i) => ({
        url: `/api/uploads/${i.resolvedFilePath}`,
        size: i.resolvedFileSize ?? null,
      })),
    photos: [] as string[],
    hero: portal.heroImage
      ? portal.heroImage.startsWith("/")
        ? portal.heroImage
        : `/api/uploads/${portal.heroImage}`
      : null,
    itineraries: itineraryItems.map((i) => ({
      id: i.itineraryId,
      url: `/portal/${portal.slug}/itinerary/${i.itineraryId}`,
      revision: i.itineraryRevision ?? null,
      updatedAt: i.itineraryUpdatedAt ?? null,
    })),
    caps: { perFile: 5242880, perPortal: 26214400 },
  };

  return (
    <>
      <PortalMetas
        state="ok"
        portalId={portal.id}
        slug={portal.slug}
        purgeAfter={purgeAfter}
        pwa={installable}
      />
      {installable && (
        <>
          <link
            rel="manifest"
            href={`/portal/${portal.slug}/manifest.webmanifest`}
            crossOrigin="use-credentials"
          />
          <script
            type="application/json"
            id="mct-portal-precache"
            dangerouslySetInnerHTML={{
              __html: JSON.stringify(precache).replace(/</g, "\\u003c"),
            }}
          />
        </>
      )}
      <PortalStateRibbon
        expiredText={wording.link_expired_ribbon}
        pausedText={wording.portal_paused_ribbon}
      />
      <ViewTracker itemKind="wall" itemId={portal.id} />
      <PortalWall
        portal={portal}
        items={itemsWithDerived}
        brand={brand}
        notices={notices}
        installLabel={
          settings.portal_install_label || "Save this trip to your phone"
        }
        showInstall={installable}
      />
    </>
  );
}

async function SessionExpired({
  state,
  portal,
}: {
  state: "expired" | "banned" | "removed";
  portal: { id: number; slug: string; isPromo: boolean | null; returnDate: string | null; keepUntil: string | null } | null;
}) {
  const wording = await getWording();
  return (
    <>
      <PortalMetas
        state={state}
        portalId={portal?.id}
        slug={portal?.slug}
        purgeAfter={portal ? purgeAfterISO(portal) : ""}
        pwa={portal ? !portal.isPromo : false}
      />
      <div className="min-h-screen flex items-center justify-center px-4">
        <div className="text-center">
          <h1 className="text-2xl font-semibold mb-4">{wording.session_heading}</h1>
          <p className="text-gray-600">{wording.session_body}</p>
        </div>
      </div>
    </>
  );
}
