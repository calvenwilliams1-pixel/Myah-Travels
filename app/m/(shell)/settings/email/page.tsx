import React from "react";
import { BackLink } from "@/components/ui/BackLink";
import { EmailQueueView } from "@/components/mobile/settings/EmailQueueView";
import { getEmailQueueForMobile } from "@/lib/mobile-api/settings-depth";

export const dynamic = "force-dynamic";

/** Email queue (parity fix slice G). */
export default async function MobileEmailQueuePage() {
  const queue = await getEmailQueueForMobile();

  return (
    <div className="mx-auto w-full max-w-[640px]">
      <BackLink href="/m/settings">Site settings</BackLink>
      <h1 className="font-sans text-ui-title font-semibold text-ui-text mt-2 mb-1">
        Email queue
      </h1>
      <p className="text-ui-secondary text-ui-muted mb-4">
        Everything the site emails goes through this queue. The send job runs
        every minute.
      </p>
      <EmailQueueView initial={queue} />
    </div>
  );
}
