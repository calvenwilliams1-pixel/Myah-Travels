import React from "react";
import {
  Award,
  Image as ImageIcon,
  KeyRound,
  Link2,
  Mail,
  Mailbox,
  MessageSquareText,
  Palette,
  Smartphone,
  Sparkles,
  Tags,
  Type,
  Type as TypeIcon,
} from "lucide-react";
import { ListGroup } from "@/components/ui/ListGroup";
import { SettingsRow } from "@/components/ui/SettingsRow";
import { getSettingsGroupForMobile } from "@/lib/mobile-api/settings";
import { resolveFontPairing } from "@/lib/theme/font-pairings";
import { BackLink } from "@/components/ui/BackLink";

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
  const portal = getSettingsGroupForMobile("portal");
  const contact = getSettingsGroupForMobile("contact");

  const siteName = String(identity.values.site_name ?? "");
  const palette = String(colours.values.palette ?? "custom");
  const pairingName = resolveFontPairing(String(fonts.values.pairing ?? "a")).name;
  const hasLinks =
    String(links.values.instagram ?? "") !== "" || String(links.values.youtube ?? "") !== "";
  const hasLogo = String(logo.values.logo_path ?? "") !== "";
  const portalLabel = String(portal.values.portal_install_label ?? "");
  const adminEmail = String(contact.values.admin_email ?? "");

  return (
    <div>
      <BackLink href="/m/site">Your site</BackLink>
      <h1 className="font-sans text-ui-title font-semibold text-ui-text mt-2 mb-1">
        Site settings
      </h1>
      <p className="text-ui-secondary text-ui-muted mb-4">Name, colours, words and more.</p>
      <ListGroup aria-label="Site settings">
        <SettingsRow
          href="/m/settings/name"
          icon={Type}
          title="Name and tagline"
          value={siteName || "Not set yet"}
        />
        <SettingsRow
          href="/m/settings/colours"
          icon={Palette}
          title="Colours"
          value={palette === "custom" ? "Your colours" : palette}
        />
        <SettingsRow
          href="/m/settings/fonts"
          icon={TypeIcon}
          title="Fonts"
          value={pairingName}
        />
        <SettingsRow
          href="/m/settings/links"
          icon={Link2}
          title="Links and footer"
          value={hasLinks ? "Instagram, YouTube" : "Not set yet"}
        />
        <SettingsRow
          href="/m/settings/logo"
          icon={ImageIcon}
          title="Logo"
          value={hasLogo ? "Custom logo" : "Using your site name"}
        />
        <SettingsRow
          href="/m/settings/portal"
          icon={Smartphone}
          title="Client portals"
          value={portalLabel || "Not set yet"}
        />
        <SettingsRow
          href="/m/settings/contact"
          icon={Mail}
          title="Admin email"
          value={adminEmail || "Not set yet"}
        />
        <SettingsRow
          href="/m/settings/wording"
          icon={MessageSquareText}
          title="Words clients read"
          value="Emails and client messages"
        />
        <SettingsRow
          href="/m/settings/tags"
          icon={Tags}
          title="Tags"
          value="Rename, merge, aliases"
        />
        <SettingsRow
          href="/m/settings/certifications"
          icon={Award}
          title="Certifications"
          value="Shown in your footer"
        />
        <SettingsRow
          href="/m/settings/email"
          icon={Mailbox}
          title="Email queue"
          value="Waiting and failed mail"
        />
        <SettingsRow
          href="/m/settings/stale"
          icon={Sparkles}
          title="Old suggestions"
          value="Clean up saved names"
        />
        <SettingsRow
          href="/m/settings/password"
          icon={KeyRound}
          title="Change password"
          value="Your sign-in password"
        />
      </ListGroup>
    </div>
  );
}
