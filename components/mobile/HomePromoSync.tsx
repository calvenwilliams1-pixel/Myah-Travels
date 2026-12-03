import React from "react";
import { getSetting } from "@/lib/settings";
import {
  parsePromoDeals,
  getPromoSyncStatus,
  describePromoSync,
} from "@/lib/promos";

/**
 * Homepage-deals sync status for the phone home (bug-hunt pass4-jobs
 * R6) — the /m mirror of the desktop dashboard card: same sentence
 * from describePromoSync, same 48h stale line, phone styling.
 */
export default async function HomePromoSync() {
  const [rawDeals, rawSyncedAt] = await Promise.all([
    getSetting("promo_deals"),
    getSetting("promo_synced_at"),
  ]);
  const status = getPromoSyncStatus(rawSyncedAt);
  const line = describePromoSync(status, parsePromoDeals(rawDeals).length);

  return (
    <div className="rounded-ui-lg border border-ui-border bg-surface p-4 shadow-card">
      <h2 className="font-sans text-ui-row font-semibold text-ui-text mb-2">
        Promos
      </h2>
      {status.state === "stale" ? (
        <p className="rounded-ui border border-warning/30 bg-amber-100 px-3 py-2 font-sans text-ui-secondary text-amber-900">
          {line}
        </p>
      ) : (
        <p className="font-sans text-ui-secondary text-ui-muted">{line}</p>
      )}
    </div>
  );
}
