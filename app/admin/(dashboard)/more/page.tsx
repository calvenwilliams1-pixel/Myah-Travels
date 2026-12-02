import React from "react";
import Link from "next/link";
import type { Metadata } from "next";
import {
  BookOpen,
  ClipboardList,
  FolderOpen,
  Home,
  Image as ImageIcon,
  LayoutTemplate,
  Luggage,
  Map,
  PenLine,
  Settings,
  Users,
  type LucideIcon,
} from "lucide-react";
import { getCurrentUser } from "@/lib/auth";
import { isGuideOwner, isGuideComplete } from "@/lib/guide";
import { getMoreGroups } from "@/components/admin/more-groups";
import { IconBadge, type IconBadgeTone } from "@/components/ui/IconBadge";
import { listPostsForMobile } from "@/lib/mobile-api/posts";
import { listPortalsForMobile } from "@/lib/mobile-api/portals";
import { listPeopleForMobile, newInquiryCount } from "@/lib/mobile-api/clients";
import { getTripsOverview } from "@/lib/tracking";
import { listBookings } from "@/lib/bookings";
import { getAllMedia } from "@/lib/media";
import { getLibraryItems } from "@/lib/content-library";
import { loadTemplatesFromDb } from "@/lib/blocks/template-store";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "More | MyCalTravels Admin",
};

/**
 * The More page (R4): one flat page of large tiles holding every
 * destination the old 12-link header had, grouped under Clients,
 * Content, and Setup. Nothing was removed, it just lives here now,
 * so the header itself can stay at Home, More, and View Site.
 *
 * Parity fix slice H (2026-12-01): tiles carry the /m home
 * treatment — fixed-hue icon wells and a live count line that
 * replaces the hint while a section has anything in it (the hint
 * stays as the empty-section fallback, exactly like the phone).
 * Counts read the same libraries the /m home reads; the extra
 * desktop-only tiles (bookings, media, library, templates) count
 * their own lists. The new-inquiry badge matches the phone's
 * People tile. Same destinations, same order, same words.
 */

const TILE_ART: Record<string, { icon: LucideIcon; tone: IconBadgeTone }> = {
  "/admin/portals": { icon: Luggage, tone: "amber" },
  "/admin/clients": { icon: Users, tone: "emerald" },
  "/admin/itineraries": { icon: Map, tone: "sky" },
  "/admin/bookings": { icon: ClipboardList, tone: "stone" },
  "/admin/posts": { icon: PenLine, tone: "brand" },
  "/admin/homepage": { icon: Home, tone: "stone" },
  "/admin/templates": { icon: LayoutTemplate, tone: "brand" },
  "/admin/media": { icon: ImageIcon, tone: "sky" },
  "/admin/content-library": { icon: FolderOpen, tone: "amber" },
  "/admin/settings": { icon: Settings, tone: "stone" },
  "/admin/guide": { icon: BookOpen, tone: "stone" },
};

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

async function settled<T>(p: Promise<T>): Promise<T | null> {
  try {
    return await p;
  } catch {
    return null;
  }
}

export default async function MorePage() {
  const user = await getCurrentUser();
  const showGuide = isGuideOwner(user?.username) && !(await isGuideComplete());
  const groups = getMoreGroups(showGuide);

  const [postsRes, portalsRes, peopleRes, trips, bookings, media, library, templates, inquiries] =
    await Promise.all([
      settled(listPostsForMobile({ limit: 1 })),
      settled(listPortalsForMobile()),
      settled(listPeopleForMobile({ limit: 50 })),
      settled(getTripsOverview()),
      settled(listBookings()),
      settled(getAllMedia()),
      settled(getLibraryItems()),
      settled(loadTemplatesFromDb()),
      settled(newInquiryCount()),
    ]);

  const counts: Record<string, string | null> = {};
  if (postsRes) {
    const { draft, published } = postsRes.counts;
    counts["/admin/posts"] =
      draft + published > 0
        ? `${published} published · ${plural(draft, "draft", "drafts")}`
        : null;
  }
  if (portalsRes) {
    counts["/admin/portals"] =
      portalsRes.portals.length > 0
        ? plural(portalsRes.portals.length, "portal", "portals")
        : null;
  }
  if (peopleRes) {
    counts["/admin/clients"] =
      peopleRes.items.length > 0
        ? `${plural(peopleRes.items.length, "person", "people")}${peopleRes.nextCursor ? "+" : ""}`
        : null;
  }
  if (trips) {
    counts["/admin/itineraries"] =
      trips.length > 0 ? plural(trips.length, "itinerary", "itineraries") : null;
  }
  if (bookings) {
    counts["/admin/bookings"] =
      bookings.length > 0 ? plural(bookings.length, "booking sheet", "booking sheets") : null;
  }
  if (media) {
    counts["/admin/media"] = media.length > 0 ? plural(media.length, "file", "files") : null;
  }
  if (library) {
    counts["/admin/content-library"] =
      library.length > 0 ? plural(library.length, "saved item", "saved items") : null;
  }
  if (templates) {
    counts["/admin/templates"] =
      templates.length > 0 ? plural(templates.length, "template", "templates") : null;
  }
  const newInquiries = inquiries ?? 0;

  return (
    <div className="space-y-8 max-w-4xl">
      <div>
        <h1 className="text-2xl font-semibold">More</h1>
        <p className="text-gray-500 mt-1">Everything else, grouped by the job it belongs to.</p>
      </div>

      {groups.map((group) => (
        <section key={group.heading}>
          <h2 className="text-lg font-semibold mb-3">{group.heading}</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {group.links.map((link) => {
              const art = TILE_ART[link.href];
              const subtext = counts[link.href] ?? null;
              return (
                <Link
                  key={link.href}
                  href={link.href}
                  className="relative flex items-start gap-3 rounded-xl border border-gray-200 bg-white px-4 py-4 min-h-[96px] hover:border-primary/50 transition-colors"
                >
                  {link.href === "/admin/clients" && newInquiries > 0 && (
                    <span
                      className="absolute top-2 right-2 min-w-5 h-5 px-1 rounded-full bg-info text-white text-ui-caption font-semibold flex items-center justify-center"
                      aria-label={`${newInquiries} new ${newInquiries === 1 ? "inquiry" : "inquiries"}`}
                    >
                      {newInquiries}
                    </span>
                  )}
                  {art && <IconBadge icon={art.icon} tone={art.tone} size="lg" />}
                  <span className="min-w-0">
                    <span className="block font-semibold text-gray-800">{link.label}</span>
                    <span className="block text-sm text-gray-500 mt-0.5">
                      {subtext ?? link.hint}
                    </span>
                  </span>
                </Link>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}
