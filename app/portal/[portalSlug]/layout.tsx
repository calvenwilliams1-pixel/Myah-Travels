import type { Metadata, Viewport } from "next";
import { getPortalBySlug } from "@/lib/portal";
import { deriveShortName, resolvePortalPackInfo } from "@/lib/portal/manifest";
import PortalServiceWorker from "@/components/portal/PortalServiceWorker";

/**
 * Per-portal PWA plumbing (offline PWA build, 2026-12-01).
 *
 * manifest: null suppresses the site-wide /m manifest that
 * app/manifest.ts auto-links into every page — portal pages render
 * the real per-portal <link rel="manifest" crossorigin=
 * "use-credentials"> themselves, because metadata.manifest cannot
 * carry the crossorigin attribute the session-gated manifest route
 * needs. This layout only supplies the iOS install metadata
 * (apple-mobile-web-app-title + touch icon), the theme colour, and
 * the service-worker registration. Promo portals get none of it:
 * they are excluded from install.
 */

export async function generateMetadata({
  params,
}: {
  params: { portalSlug: string };
}): Promise<Metadata> {
  const portal = await getPortalBySlug(params.portalSlug);
  if (!portal) return {};
  if (portal.isPromo) return { manifest: null };

  const { packInfo } = await resolvePortalPackInfo(portal);
  const title = deriveShortName({
    name: portal.heroTitle || portal.name,
    baseCity: packInfo.baseCity,
    departureDate: portal.departureDate,
    returnDate: portal.returnDate,
  });

  return {
    manifest: null,
    appleWebApp: {
      capable: true,
      title,
      statusBarStyle: "default",
    },
    icons: {
      apple: `/icons/portal/${packInfo.packId}-180.png`,
    },
  };
}

export async function generateViewport({
  params,
}: {
  params: { portalSlug: string };
}): Promise<Viewport> {
  const portal = await getPortalBySlug(params.portalSlug);
  if (!portal || portal.isPromo) return {};
  const { colours } = await resolvePortalPackInfo(portal);
  return { themeColor: colours.primary };
}

export default async function PortalSlugLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: { portalSlug: string };
}) {
  const portal = await getPortalBySlug(params.portalSlug);
  return (
    <>
      {portal && !portal.isPromo && (
        <PortalServiceWorker slug={portal.slug} portalId={portal.id} />
      )}
      {children}
    </>
  );
}
