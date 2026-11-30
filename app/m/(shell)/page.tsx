import React from "react";
import Link from "next/link";
import { PenLine, Map, Luggage, Users, Eye, Home } from "lucide-react";
import { newInquiryCount } from "@/lib/mobile-api/clients";
import { IconBadge, type IconBadgeTone } from "@/components/ui/IconBadge";

export const dynamic = "force-dynamic";

/*
 * UI polish pass (2026-11-30): section cards on the tinted canvas
 * with fixed-hue IconBadge wells (Posts brand, Trips sky, Portals
 * amber, People emerald, Preview stone). Labels, blurbs, hrefs and
 * the inquiry badge are unchanged.
 */

const BUTTONS: {
  href: string;
  label: string;
  blurb: string;
  icon: typeof PenLine;
  tone: IconBadgeTone;
}[] = [
  { href: "/m/posts", label: "Posts", blurb: "Write and publish your stories", icon: PenLine, tone: "brand" },
  { href: "/m/trips", label: "Trips", blurb: "Build itineraries day by day", icon: Map, tone: "sky" },
  { href: "/m/portals", label: "Portals", blurb: "Client trips, links and documents", icon: Luggage, tone: "amber" },
  { href: "/m/people", label: "People", blurb: "Your clients and travellers", icon: Users, tone: "emerald" },
  { href: "/m/preview", label: "Preview", blurb: "See your site like a visitor", icon: Eye, tone: "stone" },
  // Welcome editor (2026-11-30): site-wide editing hub. Quieter
  // stone tone — the five daily jobs stay visually first.
  { href: "/m/site", label: "Your site", blurb: "Your homepage welcome", icon: Home, tone: "stone" },
];

export default async function MobileHomePage() {
  const newInquiries = await newInquiryCount();
  return (
    <div>
      <h1 className="font-sans text-[20px] font-semibold leading-[26px] text-ui-text mb-1">
        What would you like to do?
      </h1>
      <p className="font-sans text-[13px] leading-[18px] text-ui-muted mb-4">
        Tap a button to get started.
      </p>
      <div className="grid grid-cols-2 gap-3">
        {BUTTONS.map((b) => (
          <Link
            key={b.href}
            href={b.href}
            className="relative block rounded-ui-lg border border-ui-border bg-surface p-3 shadow-card transition duration-100 hover:border-primary active:scale-[0.99] active:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
          >
            {b.href === "/m/people" && newInquiries > 0 && (
              <span
                className="absolute top-2 right-2 min-w-5 h-5 px-1 rounded-full bg-info text-white text-xs font-semibold flex items-center justify-center"
                aria-label={`${newInquiries} new ${newInquiries === 1 ? "inquiry" : "inquiries"}`}
              >
                {newInquiries}
              </span>
            )}
            <IconBadge icon={b.icon} tone={b.tone} />
            <span className="block font-sans text-[15px] font-semibold leading-5 text-ui-text mt-2">
              {b.label}
            </span>
            <span className="block font-sans text-xs leading-4 text-ui-muted mt-0.5">{b.blurb}</span>
          </Link>
        ))}
      </div>
    </div>
  );
}
