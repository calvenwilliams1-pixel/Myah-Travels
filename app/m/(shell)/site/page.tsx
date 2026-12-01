import React from "react";
import { Home, Images, Palette } from "lucide-react";
import { IconBadge } from "@/components/ui/IconBadge";
import { ListGroup } from "@/components/ui/ListGroup";
import { ListRow } from "@/components/ui/ListRow";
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
        <ListRow
          href="/m/welcome"
          title="Homepage welcome"
          subtitle="Photo, words, and button on your homepage"
          leading={<IconBadge icon={Home} tone="brand" />}
          chevron
        />
        <ListRow
          href="/m/photos"
          title="Photos"
          subtitle="Photos you've added to trips and posts"
          leading={<IconBadge icon={Images} tone="brand" />}
          chevron
        />
        <ListRow
          href="/m/settings"
          title="Site settings"
          subtitle="Name, colours, logo and links"
          leading={<IconBadge icon={Palette} tone="brand" />}
          chevron
        />
      </ListGroup>
    </div>
  );
}
