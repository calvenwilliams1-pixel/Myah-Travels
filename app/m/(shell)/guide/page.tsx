import React from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Check } from "lucide-react";
import { Icon } from "@/components/ui/Icon";
import { BackLink } from "@/components/ui/BackLink";
import { getGuideStepsForMobile, isGuideOwner } from "@/lib/guide";
import { getCurrentUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

/**
 * Owner guide on the phone (parity fix slice I, 2026-12-01): the same
 * six steps and the same tick-themselves-off detection as the desktop
 * guide (/admin/guide), with phone destinations. Owner-only, and gone
 * once every step is done — same disappearances as desktop.
 */

const GOOD_TO_KNOW = [
  {
    title: "Finding things",
    line: "The buttons at the bottom are Home, Posts, Trips and Portals. Everything else is one tap from Home.",
  },
  {
    title: "Everything saves as you type",
    line: "There's no Save button to hunt for. If your phone dies mid-sentence, your words are kept — the editor even offers to restore them.",
  },
  {
    title: "Travellers never need a password",
    line: "Each person gets their own private link by email. The link is their key, and it stops working a few days after the trip ends.",
  },
  {
    title: "New trip requests find you",
    line: "When someone fills in the trip form on your site, you get an email and they appear under People. Nothing to check every day.",
  },
];

export default async function MobileGuidePage() {
  const user = await getCurrentUser();
  if (!isGuideOwner(user?.username)) {
    redirect("/m");
  }

  const steps = await getGuideStepsForMobile();
  const doneCount = steps.filter((s) => s.done).length;

  if (doneCount === steps.length) {
    redirect("/m");
  }

  return (
    <div className="mx-auto w-full max-w-[640px]">
      <BackLink href="/m">Home</BackLink>
      <h1 className="font-sans text-ui-title font-semibold text-ui-text mt-2 mb-1">
        Your guide
      </h1>
      <p className="text-ui-secondary text-ui-muted mb-4">
        Six small steps. Do them in order, tap the button on each one, and
        this page ticks them off as you go. {doneCount} of {steps.length}{" "}
        done so far.
      </p>

      <div className="space-y-3">
        {steps.map((step, i) => (
          <div
            key={step.id}
            className="flex items-start gap-3 rounded-ui-lg border border-ui-border bg-surface p-4 shadow-card"
          >
            <span
              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full font-sans text-ui-row font-semibold ${
                step.done
                  ? "bg-emerald-100 text-emerald-700"
                  : "bg-primary text-white"
              }`}
              aria-hidden="true"
            >
              {step.done ? <Icon icon={Check} size={18} /> : i + 1}
            </span>
            <div className="min-w-0 flex-1">
              <h2
                className={`font-sans text-ui-row font-semibold ${
                  step.done ? "text-ui-muted line-through" : "text-ui-text"
                }`}
              >
                {step.title}
              </h2>
              <p className="text-ui-secondary text-ui-muted mt-1">{step.line}</p>
              {!step.done && (
                <Link
                  href={step.href}
                  className="mt-3 inline-flex min-h-11 items-center rounded-ui bg-primary px-4 py-2 font-sans text-ui-secondary font-medium text-white transition duration-press hover:bg-primary-dark active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
                >
                  {step.actionLabel}
                </Link>
              )}
              {step.done && (
                <p className="mt-2 font-sans text-ui-secondary font-medium text-emerald-700">
                  Done
                </p>
              )}
            </div>
          </div>
        ))}
      </div>

      <h2 className="font-sans text-ui-row font-semibold text-ui-text mt-6 mb-3">
        Good to know
      </h2>
      <div className="space-y-3">
        {GOOD_TO_KNOW.map((item) => (
          <div
            key={item.title}
            className="rounded-ui-lg border border-ui-border bg-surface p-4 shadow-card"
          >
            <p className="font-sans font-medium text-ui-text">{item.title}</p>
            <p className="text-ui-secondary text-ui-muted mt-1">{item.line}</p>
          </div>
        ))}
      </div>
    </div>
  );
}
