import React from "react";
import Link from "next/link";
import { getMemberLinkInfo, getPortalMembers, getPortals } from "@/lib/portal";
import { getMemberViewSummary } from "@/lib/tracking";
import PeopleSection from "@/components/mobile/PeopleSection";
import type { MemberCardData } from "@/components/mobile/MemberCard";

export const dynamic = "force-dynamic";

/** "Did the invite go out?" — every traveller on every trip, invite
 * status first. */
export default async function MobilePeoplePage() {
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

  const notSent = groups.reduce(
    (n, g) => n + g.members.filter((m) => m.status === "active" && !m.link.hasLink).length,
    0
  );

  return (
    <div>
      <h1 className="text-xl font-semibold mb-1">People</h1>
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
