import React from "react";
import Link from "next/link";
import { getMemberLinkInfo, getPortalMembers, getPortals } from "@/lib/portal";
import { getMemberViewSummary } from "@/lib/tracking";
import PeopleSection from "@/components/mobile/PeopleSection";
import InquiriesList from "@/components/mobile/InquiriesList";
import ClientsList from "@/components/mobile/ClientsList";
import type { MemberCardData } from "@/components/mobile/MemberCard";
import { newInquiryCount, resolvePersonIdsByEmails } from "@/lib/mobile-api/clients";

export const dynamic = "force-dynamic";

/**
 * People hub (clients-on-phone build, 2026-11-30): three segments —
 * Travellers (the original page, unchanged), Inquiries, Clients.
 * Travellers is the default so nothing moves for Myah.
 */
export default async function MobilePeoplePage({
  searchParams,
}: {
  searchParams?: { tab?: string };
}) {
  const tab =
    searchParams?.tab === "inquiries"
      ? "inquiries"
      : searchParams?.tab === "clients"
        ? "clients"
        : "travellers";
  const newCount = await newInquiryCount();

  const segments = [
    { key: "travellers", label: "Travellers", href: "/m/people" },
    {
      key: "inquiries",
      label: newCount > 0 ? `Inquiries · ${newCount}` : "Inquiries",
      href: "/m/people?tab=inquiries",
    },
    { key: "clients", label: "Clients", href: "/m/people?tab=clients" },
  ] as const;

  return (
    <div>
      <h1 className="text-xl font-semibold mb-3">People</h1>
      <div
        className="flex rounded-lg bg-gray-200 p-1 mb-4"
        role="tablist"
        aria-label="People sections"
      >
        {segments.map((s) => (
          <Link
            key={s.key}
            href={s.href}
            role="tab"
            aria-selected={tab === s.key}
            className={`flex-1 text-center rounded-md px-2 py-1.5 text-sm font-medium ${
              tab === s.key ? "bg-white text-gray-900 shadow-sm" : "text-gray-600"
            }`}
          >
            {s.label}
          </Link>
        ))}
      </div>

      {tab === "inquiries" ? (
        <InquiriesList />
      ) : tab === "clients" ? (
        <ClientsList />
      ) : (
        <TravellersTab />
      )}
    </div>
  );
}

/** The original People page content — travellers by portal. */
async function TravellersTab() {
  const portals = await getPortals();

  const groups: { portalId: number; portalName: string; members: MemberCardData[] }[] = [];
  for (const portal of portals) {
    const members = await getPortalMembers(portal.id);
    if (members.length === 0) continue;
    const [linkInfo, viewInfo] = await Promise.all([
      getMemberLinkInfo(portal.id),
      getMemberViewSummary(portal.id),
    ]);
    groups.push({
      portalId: portal.id,
      portalName: portal.name,
      members: members.map((m) => {
        const link = linkInfo.get(m.id);
        const v = viewInfo.get(m.id);
        return {
          id: m.id,
          name: m.name,
          email: m.email,
          status: m.status,
          link: {
            lastSentAt: link?.lastSentAt ?? null,
            openedAt: link?.openedAt ?? null,
            hasLink: link?.hasLink ?? false,
          },
          lastVisitedAt: v?.lastVisitedAt ?? null,
          documentsOpened: v?.documentsOpened ?? 0,
          documentsTotal: v?.documentsTotal ?? 0,
          itineraryUpdatedSinceView: v?.itineraryUpdatedSinceView ?? false,
        };
      }),
    });
  }

  // Cross-link travellers to their client-book record (one query).
  const personIds = await resolvePersonIdsByEmails(
    groups.flatMap((g) => g.members.map((m) => m.email))
  );
  for (const g of groups) {
    for (const m of g.members) {
      m.personId = personIds.get(m.email.trim().toLowerCase()) ?? null;
    }
  }

  const notSent = groups.reduce(
    (n, g) => n + g.members.filter((m) => m.status === "active" && !m.link.hasLink).length,
    0
  );

  return (
    <div>
      <p className="text-sm text-gray-500 mb-4">
        {notSent > 0
          ? `${notSent} ${notSent === 1 ? "traveller hasn't" : "travellers haven't"} been sent a link yet.`
          : "Everyone has a link. Opened ones show green."}
      </p>
      {groups.length === 0 ? (
        <p className="text-sm text-gray-500">
          No travellers yet. Open a trip to add the first one.
        </p>
      ) : (
        <div className="space-y-6">
          {groups.map((g) => (
            <div key={g.portalId}>
              <Link
                href={`/m/portals/${g.portalId}`}
                className="font-semibold text-gray-900 hover:underline"
              >
                {g.portalName}
              </Link>
              <div className="mt-2">
                <PeopleSection portalId={g.portalId} members={g.members} />
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
