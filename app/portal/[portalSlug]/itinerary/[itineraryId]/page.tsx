import React from "react";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { getPortalSessionState, getPortalBySlug, portalSessionCookieName, LEGACY_PORTAL_SESSION_COOKIE } from "@/lib/portal";
import { isItineraryHiddenFromWall } from "@/lib/portal-items";
import { getFullItinerary } from "@/lib/itineraries";
import { logActivity } from "@/lib/logging";
import ItineraryView from "@/components/portal/itinerary/ItineraryView";
import ViewTracker from "@/components/portal/ViewTracker";
import PortalStateRibbon from "@/components/portal/PortalStateRibbon";
import TodayMarker from "@/components/portal/TodayMarker";
import { getAllSettings } from "@/lib/settings";
import { getWording } from "@/lib/wording";
import { computePurgeDate } from "@/lib/jobs/portal-purge";

export const dynamic = "force-dynamic";

/**
 * Offline-PWA plumbing (2026-12-01): see the wall page for the full
 * note. This page emits the same `mct-portal-*` meta tags plus the
 * itinerary revision/updatedAt stamps the service worker and the
 * "Itinerary updated" indicator read.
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
  revision,
  updatedAt,
}: {
  state: "ok" | "expired" | "banned" | "removed" | "paused";
  portalId?: number | null;
  slug?: string;
  purgeAfter?: string;
  pwa: boolean;
  revision?: number | null;
  updatedAt?: string | null;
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
      {revision != null && (
        <meta name="mct-portal-revision" content={String(revision)} />
      )}
      {updatedAt && (
        <meta name="mct-portal-updated-at" content={updatedAt} />
      )}
    </>
  );
}

type PortalRow = {
  id: number;
  slug: string;
  isPromo: boolean | null;
  returnDate: string | null;
  keepUntil: string | null;
};

export default async function ClientItineraryPage({
  params,
}: {
  params: { portalSlug: string; itineraryId: string };
}) {
  const portal = await getPortalBySlug(params.portalSlug);

  const cookieStore = await cookies();
  const sessionId = portal
    ? cookieStore.get(portalSessionCookieName(portal.id))?.value ??
      cookieStore.get(LEGACY_PORTAL_SESSION_COOKIE)?.value
    : cookieStore.get(LEGACY_PORTAL_SESSION_COOKIE)?.value;

  const { state, session } = await getPortalSessionState(sessionId, portal);

  if (state === "banned" || state === "removed")
    return <SessionExpired state={state} portal={portal} />;
  if (state !== "ok" || !session)
    return <SessionExpired state="expired" portal={portal} />;

  if (!portal || portal.id !== session.portalId) {
    return <AccessDenied state="expired" portal={portal} slug={params.portalSlug} />;
  }
  if (!portal.isActive) {
    return <AccessDenied state="paused" portal={portal} slug={params.portalSlug} />;
  }

  const settings = await getAllSettings();
  const itinerary = await getFullItinerary(Number(params.itineraryId));
  if (!itinerary || itinerary.portalId !== portal.id) {
    notFound();
  }

  // Hide = private (consensus A, 2026-12-03): an itinerary whose
  // wall rows are all hidden is not readable by direct URL either.
  // "paused" metas keep the SW from caching this denial over the
  // saved copy (cache purge is a separate follow-up).
  if (await isItineraryHiddenFromWall(portal.id, itinerary.id)) {
    return <AccessDenied state="paused" portal={portal} slug={params.portalSlug} />;
  }

  await logActivity({
    userId: null,
    actionType: "itinerary_view",
    entityType: "itinerary",
    entityId: itinerary.id,
    details: `Itinerary viewed by member ${session.memberId}`,
  });

  const wording = await getWording();
  const installable = !portal.isPromo;

  return (
    <>
      <PortalMetas
        state="ok"
        portalId={portal.id}
        slug={portal.slug}
        purgeAfter={purgeAfterISO(portal)}
        pwa={installable}
        revision={itinerary.revision}
        updatedAt={itinerary.updatedAt}
      />
      {installable && (
        <link
          rel="manifest"
          href={`/portal/${portal.slug}/manifest.webmanifest`}
          crossOrigin="use-credentials"
        />
      )}
      <PortalStateRibbon
        expiredText={wording.link_expired_ribbon}
        pausedText={wording.portal_paused_ribbon}
      />
      <TodayMarker />
      <ViewTracker itemKind="itinerary" itemId={itinerary.id} />
      <ItineraryView
        itinerary={itinerary}
        portalSlug={params.portalSlug}
        coverImage={portal.heroImage}
        sitePalette={{
          primary: settings.primary_color || "#4a7c59",
          accent: settings.accent_color || "#6b9ac4",
        }}
      />
    </>
  );
}

async function SessionExpired({
  state,
  portal,
}: {
  state: "expired" | "banned" | "removed";
  portal: PortalRow | null;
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

function AccessDenied({
  state,
  portal,
  slug,
}: {
  state: "expired" | "paused";
  portal: PortalRow | null;
  slug: string;
}) {
  return (
    <>
      <PortalMetas
        state={state}
        portalId={portal?.id}
        slug={portal?.slug ?? slug}
        purgeAfter={portal ? purgeAfterISO(portal) : ""}
        pwa={portal ? !portal.isPromo : false}
      />
      <div className="min-h-screen flex items-center justify-center px-4">
        <div className="text-center">
          <h1 className="text-2xl font-semibold mb-4">Access Denied</h1>
          <p className="text-gray-600">This itinerary is not accessible.</p>
        </div>
      </div>
    </>
  );
}
