import React from "react";
import Link from "next/link";
import { Compass } from "lucide-react";
import { IconBadge } from "@/components/ui/IconBadge";
import { getGuideStepsForMobile, isGuideOwner } from "@/lib/guide";
import { getCurrentUser } from "@/lib/auth";

/**
 * Getting-started card for the phone home (parity fix slice I,
 * 2026-12-01) — the /m mirror of the desktop dashboard's
 * GettingStartedCard. Same disappearances: owner-only, and gone once
 * every step is done. Phone-shaped: progress + just the next step,
 * with the full list one tap away on /m/guide.
 */
export default async function GuideCard() {
  const user = await getCurrentUser();
  if (!isGuideOwner(user?.username)) {
    return null;
  }

  const steps = await getGuideStepsForMobile();
  const doneCount = steps.filter((s) => s.done).length;
  const next = steps.find((s) => !s.done);

  if (!next) {
    return null;
  }

  return (
    <div className="mb-3 rounded-ui-lg border border-primary/30 bg-surface p-4 shadow-card">
      <div className="flex items-center gap-3">
        <IconBadge icon={Compass} tone="brand" size="lg" />
        <span className="min-w-0 flex-1">
          <span className="block font-sans text-ui-row font-semibold text-ui-text">
            Start here — your first trip
          </span>
          <span className="block font-sans text-ui-secondary text-ui-muted mt-1">
            {doneCount} of {steps.length} done
          </span>
        </span>
      </div>
      <div className="h-2 rounded-full bg-canvas overflow-hidden mt-3 mb-3">
        <div
          className="h-full bg-primary rounded-full transition-all"
          style={{ width: `${(doneCount / steps.length) * 100}%` }}
        />
      </div>
      <p className="font-sans text-ui-secondary text-ui-muted">
        Next: <span className="font-medium text-ui-text">{next.title}</span>
      </p>
      <div className="flex flex-wrap gap-2 mt-3">
        <Link
          href={next.href}
          className="inline-flex min-h-11 items-center rounded-ui bg-primary px-4 py-2 font-sans text-ui-secondary font-medium text-white transition duration-press hover:bg-primary-dark active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
        >
          {next.actionLabel}
        </Link>
        <Link
          href="/m/guide"
          className="inline-flex min-h-11 items-center rounded-ui border border-ui-border bg-surface px-4 py-2 font-sans text-ui-secondary font-medium text-ui-text transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          Open the guide
        </Link>
      </div>
    </div>
  );
}
