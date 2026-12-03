import React from "react";
import { getSetting } from "@/lib/settings";
import {
  parsePromoDeals,
  getPromoSyncStatus,
  describePromoSync,
} from "@/lib/promos";
import { Card } from "@/components/ui/Card";

/**
 * Homepage-deals sync status (bug-hunt pass4-jobs R6): the daily promo
 * sync stamps `promo_synced_at`, and this card is its first reader —
 * so a broken sync shows up here instead of silently aging on the
 * homepage. Fresh = one quiet line; over 48h old = amber warning.
 * The /m mirror is HomePromoSync (same sentence, phone styling).
 */
export default async function PromoSyncStatus() {
  const [rawDeals, rawSyncedAt] = await Promise.all([
    getSetting("promo_deals"),
    getSetting("promo_synced_at"),
  ]);
  const status = getPromoSyncStatus(rawSyncedAt);
  const line = describePromoSync(status, parsePromoDeals(rawDeals).length);

  return (
    <Card>
      <h3 className="font-semibold mb-2">Promos</h3>
      {status.state === "stale" ? (
        <p className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-sm text-amber-800">
          {line}
        </p>
      ) : (
        <p className="text-sm text-gray-500">{line}</p>
      )}
    </Card>
  );
}
