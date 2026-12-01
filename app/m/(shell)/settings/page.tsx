import React from "react";
import Link from "next/link";
import { Image as ImageIcon, Link2, Palette, Type, Type as TypeIcon } from "lucide-react";
import { IconBadge } from "@/components/ui/IconBadge";
import { ListGroup } from "@/components/ui/ListGroup";
import { ListRow } from "@/components/ui/ListRow";
import { getSettingsGroupForMobile } from "@/lib/mobile-api/settings";
import { resolveFontPairing } from "@/lib/theme/font-pairings";

export const dynamic = "force-dynamic";

/**
 * Site settings rows (settings surface, 2026-11-30): one row
 * per concern, subtitles show the current value so the state
 * is visible without opening anything.
 */
export default function MobileSettingsPage() {
  const identity = getSettingsGroupForMobile("identity");
  const colours = getSettingsGroupForMobile("colours");
  const fonts = getSettingsGroupForMobile("fonts");
  const links = getSettingsGroupForMobile("links");
  const logo = getSettingsGroupForMobile("logo");

  const siteName = String(identity.values.site_name ?? "");
  const palette = String(colours.values.palette ?? "custom");
  const pairingName = resolveFontPairing(String(fonts.values.pairing ?? "a")).name;
  const hasLinks =
    String(links.values.instagram ?? "") !== "" || String(links.values.youtube ?? "") !== "";
  const hasLogo = String(logo.values.logo_path ?? "") !== "";

  return (
    <div>
      <Link
        href="/m/site"
        className="font-sans text-sm font-medium text-[var(--color-primary-text)] hover:underline min-h-[44px] inline-flex items-center rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
      >
        ← Your site
      </Link>
      <h1 className="font-sans text-[20px] font-semibold leading-[26px] text-ui-text mt-2 mb-1">
        Site settings
      </h1>
      <p className="text-sm text-ui-muted mb-4">Name, colours, logo and links.</p>
      <ListGroup aria-label="Site settings">
        <ListRow
          href="/m/settings/name"
          title="Name and tagline"
          subtitle={siteName || "Not set yet"}
          leading={<IconBadge icon={Type} tone="brand" />}
          chevron
        />
        <ListRow
          href="/m/settings/colours"
          title="Colours"
          subtitle={palette === "custom" ? "Your colours" : palette}
          leading={<IconBadge icon={Palette} tone="brand" />}
          chevron
        />
        <ListRow
          href="/m/settings/fonts"
          title="Fonts"
          subtitle={pairingName}
          leading={<IconBadge icon={TypeIcon} tone="brand" />}
          chevron
        />
        <ListRow
          href="/m/settings/links"
          title="Links and footer"
          subtitle={hasLinks ? "Instagram, YouTube" : "Not set yet"}
          leading={<IconBadge icon={Link2} tone="brand" />}
          chevron
        />
        <ListRow
          href="/m/settings/logo"
          title="Logo"
          subtitle={hasLogo ? "Custom logo" : "Using your site name"}
          leading={<IconBadge icon={ImageIcon} tone="brand" />}
          chevron
        />
      </ListGroup>
    </div>
  );
}
