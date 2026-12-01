import React from "react";
import Link from "next/link";
import { getSettingsGroupForMobile } from "@/lib/mobile-api/settings";
import { LinksEditor } from "@/components/mobile/settings/LinksEditor";
import { BackLink } from "@/components/ui/BackLink";

export const dynamic = "force-dynamic";

/** Social links & footer line (settings surface v1.1, 2026-11-30). */
export default function MobileSettingsLinksPage() {
  const initial = getSettingsGroupForMobile("links");

  return (
    <div className="mx-auto w-full max-w-[640px]">
      <BackLink href="/m/settings">Site settings</BackLink>
      <h1 className="font-sans text-ui-title font-semibold text-ui-text mt-2 mb-1">
        Links and footer
      </h1>
      <p className="text-ui-secondary text-ui-muted mb-4">Where visitors can find you.</p>
      <LinksEditor initial={initial} />
    </div>
  );
}
