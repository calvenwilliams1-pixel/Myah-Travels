import React from "react";
import Link from "next/link";
import { Home, Images, Palette } from "lucide-react";
import { IconBadge } from "@/components/ui/IconBadge";
import { ListGroup } from "@/components/ui/ListGroup";
import { ListRow } from "@/components/ui/ListRow";

export const dynamic = "force-dynamic";

/**
 * "Your site" hub (welcome editor, 2026-11-30): the home for
 * site-wide editing on the phone. The welcome editor is the
 * first row; the settings surface adds its row here next.
 */
export default function MobileSiteHubPage() {
  return (
    <div>
      <Link
        href="/m"
        className="font-sans text-sm font-medium text-[var(--color-primary-text)] hover:underline min-h-[44px] inline-flex items-center rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
      >
        ← Home
      </Link>
      <h1 className="font-sans text-[20px] font-semibold leading-[26px] text-ui-text mt-2 mb-1">
        Your site
      </h1>
      <p className="text-sm text-ui-muted mb-4">How your website looks to visitors.</p>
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
