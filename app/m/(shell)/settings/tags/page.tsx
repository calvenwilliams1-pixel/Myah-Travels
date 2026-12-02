import React from "react";
import { BackLink } from "@/components/ui/BackLink";
import { TagsManager } from "@/components/mobile/settings/TagsManager";
import { listTagsForMobile } from "@/lib/mobile-api/settings-depth";

export const dynamic = "force-dynamic";

/** Tags (parity fix slice G): rename, merge, aliases. */
export default async function MobileTagsPage() {
  const { tags } = await listTagsForMobile();

  return (
    <div className="mx-auto w-full max-w-[640px]">
      <BackLink href="/m/settings">Site settings</BackLink>
      <h1 className="font-sans text-ui-title font-semibold text-ui-text mt-2 mb-1">
        Tags
      </h1>
      <p className="text-ui-secondary text-ui-muted mb-4">
        Tap a tag to rename it, merge it into another, or manage its aliases.
      </p>
      <TagsManager initialTags={tags} />
    </div>
  );
}
