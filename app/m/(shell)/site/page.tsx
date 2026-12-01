import React from "react";
import { Home, Images, Palette } from "lucide-react";
import { ListGroup } from "@/components/ui/ListGroup";
import { SettingsRow } from "@/components/ui/SettingsRow";
import { BackLink } from "@/components/ui/BackLink";

export const dynamic = "force-dynamic";

/**
 * "Your site" hub (welcome editor, 2026-11-30): the home for
 * site-wide editing on the phone. The welcome editor is the
 * first row; the settings surface adds its row here next.
 */
export default function MobileSiteHubPage() {
  return (
    <div>
      <BackLink href="/m">Home</BackLink>
      <h1 className="font-sans text-ui-title font-semibold text-ui-text mt-2 mb-1">
        Your site
      </h1>
      <p className="text-ui-secondary text-ui-muted mb-4">How your website looks to visitors.</p>
      <ListGroup aria-label="Your site">
        <SettingsRow
          href="/m/welcome"
          icon={Home}
          title="Homepage welcome"
          value="Photo, words, and button on your homepage"
        />
        <SettingsRow
          href="/m/photos"
          icon={Images}
          title="Photos"
          value="Photos you've added to trips and posts"
        />
        <SettingsRow
          href="/m/settings"
          icon={Palette}
          title="Site settings"
          value="Name, colours, logo and links"
        />
      </ListGroup>
    </div>
  );
}
