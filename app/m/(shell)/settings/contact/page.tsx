import React from "react";
import { getSettingsGroupForMobile } from "@/lib/mobile-api/settings";
import { ContactEditor } from "@/components/mobile/settings/ContactEditor";
import { BackLink } from "@/components/ui/BackLink";

export const dynamic = "force-dynamic";

/** Admin email (parity fix slice G). */
export default function MobileContactPage() {
  const initial = getSettingsGroupForMobile("contact");

  return (
    <div className="mx-auto w-full max-w-[640px]">
      <BackLink href="/m/settings">Site settings</BackLink>
      <h1 className="font-sans text-ui-title font-semibold text-ui-text mt-2 mb-1">
        Admin email
      </h1>
      <p className="text-ui-secondary text-ui-muted mb-4">
        Where site notices go.
      </p>
      <ContactEditor initial={initial} />
    </div>
  );
}
