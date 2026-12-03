import React from "react";
import Link from "next/link";
import { PenLine, Map, Luggage, Users, Eye, Home } from "lucide-react";
import { newInquiryCount, listPeopleForMobile } from "@/lib/mobile-api/clients";
import { listPostsForMobile } from "@/lib/mobile-api/posts";
import { listPortalsForMobile } from "@/lib/mobile-api/portals";
import { getTripsOverview } from "@/lib/tracking";
import { IconBadge, type IconBadgeTone } from "@/components/ui/IconBadge";
import GuideCard from "@/components/mobile/GuideCard";
import HomeActivity from "@/components/mobile/HomeActivity";
import HomeStorage from "@/components/mobile/HomeStorage";
import HomePromoSync from "@/components/mobile/HomePromoSync";

export const dynamic = "force-dynamic";

/*
 * UI polish pass (2026-11-30): section cards on the tinted canvas
 * with fixed-hue IconBadge wells (Posts brand, Trips sky, Portals
 * amber, People emerald, Preview stone). Labels, blurbs, hrefs and
 * the inquiry badge are unchanged.
 *
 * UI round 2 Drop 2 (2026-12-01): serif greeting, 140px tiles
 * with 56px wells, live count subtext (falls back to the blurb
 * when a section is empty), first-run card until the first post
 * exists. Same six tiles, same order, same labels.
 */

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

export default async function MobileHomePage() {
  const [newInquiries, postsRes, trips, portalsRes, peopleRes] = await Promise.all([
    newInquiryCount(),
    listPostsForMobile({ limit: 1 }),
    getTripsOverview(),
    listPortalsForMobile(),
    listPeopleForMobile({ limit: 50 }),
  ]);

  const { draft, published } = postsRes.counts;
  const postsTotal = draft + published;
  const peopleCount = peopleRes.items.length;
  const peopleText =
    peopleCount > 0
      ? `${plural(peopleCount, "person", "people")}${peopleRes.nextCursor ? "+" : ""}`
      : null;

  const buttons: {
    href: string;
    label: string;
    blurb: string;
    subtext: string | null;
    icon: typeof PenLine;
    tone: IconBadgeTone;
  }[] = [
    {
      href: "/m/posts",
      label: "Posts",
      blurb: "Write and publish your stories",
      subtext:
        postsTotal > 0
          ? `${published} published · ${plural(draft, "draft", "drafts")}`
          : null,
      icon: PenLine,
      tone: "brand",
    },
    {
      href: "/m/trips",
      label: "Trips",
      blurb: "Build itineraries day by day",
      subtext: trips.length > 0 ? plural(trips.length, "trip", "trips") : null,
      icon: Map,
      tone: "sky",
    },
    {
      href: "/m/portals",
      label: "Portals",
      blurb: "Client trips, links and documents",
      subtext:
        portalsRes.portals.length > 0
          ? plural(portalsRes.portals.length, "portal", "portals")
          : null,
      icon: Luggage,
      tone: "amber",
    },
    {
      href: "/m/people",
      label: "People",
      blurb: "Your clients and travellers",
      subtext: peopleText,
      icon: Users,
      tone: "emerald",
    },
    { href: "/m/preview", label: "Preview", blurb: "See your site like a visitor", subtext: null, icon: Eye, tone: "stone" },
    // Welcome editor (2026-11-30): site-wide editing hub. Quieter
    // stone tone — the five daily jobs stay visually first.
    { href: "/m/site", label: "Your site", blurb: "Your homepage welcome", subtext: null, icon: Home, tone: "stone" },
  ];

  return (
    <div>
      <h1 className="font-display text-ui-greeting font-semibold text-ui-text mb-1">
        What would you like to do?
      </h1>
      <p className="font-sans text-ui-secondary text-ui-muted mb-4">
        Tap a button to get started.
      </p>

      <GuideCard />

      {postsTotal === 0 && (
        <Link
          href="/m/posts/new"
          className="mb-3 flex items-center gap-3 rounded-ui-lg border border-primary/30 bg-surface p-4 shadow-card transition duration-press hover:border-primary active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
        >
          <IconBadge icon={PenLine} tone="brand" size="lg" />
          <span className="min-w-0 flex-1">
            <span className="block font-sans text-ui-row font-semibold text-ui-text">
              Start your first story
            </span>
            <span className="block font-sans text-ui-secondary text-ui-muted mt-1">
              Tap here to write your first post.
            </span>
          </span>
        </Link>
      )}

      <div className="grid grid-cols-2 gap-3">
        {buttons.map((b) => (
          <Link
            key={b.href}
            href={b.href}
            className="relative block min-h-[140px] rounded-ui-lg border border-ui-border bg-surface p-4 shadow-card transition duration-press hover:border-primary active:scale-[0.98] active:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
          >
            {b.href === "/m/people" && newInquiries > 0 && (
              <span
                className="absolute top-2 right-2 min-w-5 h-5 px-1 rounded-full bg-info text-white text-ui-caption font-semibold flex items-center justify-center"
                aria-label={`${newInquiries} new ${newInquiries === 1 ? "inquiry" : "inquiries"}`}
              >
                {newInquiries}
              </span>
            )}
            <IconBadge icon={b.icon} tone={b.tone} size="lg" />
            <span className="block font-sans text-ui-row font-semibold text-ui-text mt-2">
              {b.label}
            </span>
            <span className="block font-sans text-ui-secondary text-ui-muted mt-1">
              {b.subtext ?? b.blurb}
            </span>
          </Link>
        ))}
      </div>

      <div className="mt-3 space-y-3">
        <HomeActivity />
        <HomeStorage />
        <HomePromoSync />
      </div>
    </div>
  );
}
