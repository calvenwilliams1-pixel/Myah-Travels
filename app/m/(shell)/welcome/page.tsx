import React from "react";
import Link from "next/link";
import { getWelcomeForMobile } from "@/lib/mobile-api/welcome";
import WelcomeEditor from "@/components/mobile/WelcomeEditor";

export const dynamic = "force-dynamic";

/** The homepage welcome editor: photo, words, button, layout. */
export default function MobileWelcomePage() {
  const initial = getWelcomeForMobile();

  return (
    <div>
      <Link
        href="/m/site"
        className="font-sans text-sm font-medium text-[var(--color-primary-text)] hover:underline min-h-[44px] inline-flex items-center rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
      >
        ← Your site
      </Link>
      <h1 className="font-sans text-[20px] font-semibold leading-[26px] text-ui-text mt-2 mb-1">
        Welcome
      </h1>
      <p className="text-sm text-ui-muted mb-4">The first thing visitors see.</p>
      <WelcomeEditor initial={initial} />
    </div>
  );
}
