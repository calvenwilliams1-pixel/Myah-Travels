import React from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getPortalById, getPortalMembers } from "@/lib/portal";
import { getMemberViewSummary } from "@/lib/tracking";

export const dynamic = "force-dynamic";

function fmtDate(iso: string | null): string {
  if (!iso) return "";
  return new Date(iso).toLocaleDateString("en-CA", {
    month: "short",
    day: "numeric",
    timeZone: "America/Toronto",
  });
}

export default async function MobilePortalDetailPage({
  params,
}: {
  params: { id: string };
}) {
  const portal = await getPortalById(Number(params.id));
  if (!portal) notFound();

  const members = await getPortalMembers(portal.id);
  const viewInfo = await getMemberViewSummary(portal.id);

  return (
    <div>
      <Link href="/m/portals" className="text-sm text-primary hover:underline">
        ← Portals
      </Link>
      <h1 className="text-xl font-semibold mt-2">{portal.name}</h1>
      <p className="text-sm text-gray-500 mb-4">
        {portal.isPromo
          ? "Permanent deals portal"
          : `${portal.departureDate || "—"} to ${portal.returnDate || "—"}`}
      </p>

      <Link
        href={`/m/portals/${portal.id}/preview`}
        className="block bg-primary text-white text-center font-medium rounded-lg px-4 py-3 mb-5 hover:opacity-90"
      >
        Preview what clients see
      </Link>

      <h2 className="font-semibold mb-2">Members ({members.length})</h2>
      {members.length === 0 ? (
        <p className="text-sm text-gray-500">No members yet.</p>
      ) : (
        <div className="space-y-3">
          {members.map((m) => {
            const v = viewInfo.get(m.id);
            return (
              <div
                key={m.id}
                className="bg-white border border-gray-200 rounded-lg p-4 shadow-sm"
              >
                <p className="font-medium text-gray-900">{m.name || "—"}</p>
                <p className="text-sm text-gray-600 break-all">{m.email}</p>
                {m.status === "banned" ? (
                  <p className="text-xs text-red-700 mt-1">Banned</p>
                ) : v && (v.lastVisitedAt || v.documentsOpened > 0 || v.itineraryUpdatedSinceView) ? (
                  <div className="text-xs text-gray-500 mt-1 space-y-0.5">
                    {v.lastVisitedAt && (
                      <p>Last visited {fmtDate(v.lastVisitedAt)}</p>
                    )}
                    {v.documentsTotal > 0 && (
                      <p>
                        Opened {v.documentsOpened} of {v.documentsTotal}{" "}
                        {v.documentsTotal === 1 ? "document" : "documents"}
                      </p>
                    )}
                    {v.itineraryUpdatedSinceView && (
                      <p>Itinerary updated since they last looked</p>
                    )}
                  </div>
                ) : (
                  <p className="text-xs text-gray-400 mt-1">No visits yet</p>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
