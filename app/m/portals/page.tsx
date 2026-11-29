import React from "react";
import Link from "next/link";
import { getPortals } from "@/lib/portal";
import { getPortalActivitySummary } from "@/lib/tracking";

export const dynamic = "force-dynamic";

function fmtDate(iso: string | null): string {
  if (!iso) return "";
  return new Date(iso).toLocaleDateString("en-CA", {
    month: "short",
    day: "numeric",
    timeZone: "America/Toronto",
  });
}

export default async function MobilePortalsPage() {
  const portals = await getPortals();
  const summaries = await Promise.all(
    portals.map((p) => getPortalActivitySummary(p.id))
  );

  return (
    <div>
      <h1 className="text-xl font-semibold mb-4">Portals</h1>
      {portals.length === 0 ? (
        <p className="text-sm text-gray-500">No portals yet.</p>
      ) : (
        <div className="space-y-3">
          {portals.map((portal, i) => {
            const s = summaries[i];
            return (
              <Link
                key={portal.id}
                href={`/m/portals/${portal.id}`}
                className="block bg-white border border-gray-200 rounded-lg p-4 shadow-sm hover:border-gray-300"
              >
                <div className="flex items-start justify-between gap-2">
                  <h2 className="font-semibold text-gray-900">{portal.name}</h2>
                  {portal.isPromo && (
                    <span className="text-xs px-2 py-0.5 rounded bg-gray-100 text-gray-600 whitespace-nowrap">
                      Promo
                    </span>
                  )}
                </div>
                <p className="text-sm text-gray-500 mt-0.5">
                  {portal.isPromo
                    ? "Permanent deals portal"
                    : `${portal.departureDate || "—"} to ${portal.returnDate || "—"}`}
                </p>
                <p className="text-sm text-gray-600 mt-2">
                  {s.membersTotal}{" "}
                  {s.membersTotal === 1 ? "member" : "members"}
                  {s.membersVisited > 0 && ` · ${s.membersVisited} visited`}
                  {s.documentsTotal > 0 &&
                    ` · ${s.documentsOpened} of ${s.documentsTotal} documents opened`}
                </p>
                {s.lastActivityAt && (
                  <p className="text-xs text-gray-400 mt-1">
                    Last activity {fmtDate(s.lastActivityAt)}
                  </p>
                )}
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
