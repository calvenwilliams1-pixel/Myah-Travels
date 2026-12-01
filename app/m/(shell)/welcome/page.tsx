import React from "react";
import { getWelcomeForMobile } from "@/lib/mobile-api/welcome";
import WelcomeEditor from "@/components/mobile/WelcomeEditor";
import { BackLink } from "@/components/ui/BackLink";

export const dynamic = "force-dynamic";

/** The homepage welcome editor: photo, words, button, layout. */
export default function MobileWelcomePage() {
  const initial = getWelcomeForMobile();

  return (
    <div className="mx-auto w-full max-w-[640px]">
      <BackLink href="/m/site">Your site</BackLink>
      <h1 className="font-sans text-ui-title font-semibold text-ui-text mt-2 mb-1">
        Welcome
      </h1>
      <p className="text-ui-secondary text-ui-muted mb-4">The first thing visitors see.</p>
      <WelcomeEditor initial={initial} />
    </div>
  );
}
