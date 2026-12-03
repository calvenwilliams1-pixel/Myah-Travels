/**
 * Offline-PWA precache manifest for a client portal (2026-12-01),
 * extracted from the portal wall page so the visibility rule is
 * unit-testable (consensus A, 2026-12-03): hidden wall items are
 * NEVER precached. Hide means clients can't see or open the item;
 * pushing it to member devices (and listing its URL in page source)
 * would defeat that. The wall itself still receives hidden items —
 * admin preview dims them — only this device-bound manifest
 * filters. Copies already on a device are NOT purged here; cache
 * purge is a separate tracked follow-up.
 */

export interface PrecacheItemLike {
  isVisible?: boolean | null;
  itineraryId?: number | null;
  resolvedFilePath?: string | null;
  resolvedFileSize?: number | null;
  itineraryRevision?: number | null;
  itineraryUpdatedAt?: string | null;
}

export interface PortalPrecache {
  v: 1;
  portalId: number;
  slug: string;
  purgeAfter: string;
  departureDate: string | null;
  pages: string[];
  documents: { url: string; size: number | null }[];
  photos: string[];
  hero: string | null;
  itineraries: {
    id: number | null;
    url: string;
    revision: number | null;
    updatedAt: string | null;
  }[];
  caps: { perFile: number; perPortal: number };
}

export function buildPortalPrecache(args: {
  portalId: number;
  slug: string;
  purgeAfter: string;
  departureDate: string | null;
  heroImage: string | null;
  items: PrecacheItemLike[];
}): PortalPrecache {
  const { portalId, slug, purgeAfter, departureDate, heroImage } = args;
  // Hide = private (consensus A): only client-visible items are
  // pushed to devices. Same predicate PortalWall uses for clients.
  const visibleItems = args.items.filter((i) => i.isVisible !== false);
  const itineraryItems = visibleItems.filter((i) => i.itineraryId != null);
  return {
    v: 1,
    portalId,
    slug,
    purgeAfter,
    departureDate,
    pages: [
      `/portal/${slug}`,
      ...itineraryItems.map((i) => `/portal/${slug}/itinerary/${i.itineraryId}`),
    ],
    documents: visibleItems
      .filter((i) => i.resolvedFilePath)
      .map((i) => ({
        url: `/api/uploads/${i.resolvedFilePath}`,
        size: i.resolvedFileSize ?? null,
      })),
    photos: [],
    hero: heroImage
      ? heroImage.startsWith("/")
        ? heroImage
        : `/api/uploads/${heroImage}`
      : null,
    itineraries: itineraryItems.map((i) => ({
      id: i.itineraryId ?? null,
      url: `/portal/${slug}/itinerary/${i.itineraryId}`,
      revision: i.itineraryRevision ?? null,
      updatedAt: i.itineraryUpdatedAt ?? null,
    })),
    caps: { perFile: 5242880, perPortal: 26214400 },
  };
}
