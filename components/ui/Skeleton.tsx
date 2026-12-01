import React from "react";

/*
 * UI round 2 (2026-12-01) — skeleton placeholders for client-
 * fetched lists/grids. Exact heights so nothing shifts when the
 * real rows land (CLS≈0); 1.6s pulse. Always shown through
 * useDelayedLoading (250ms) so fast loads never flicker.
 */

export function Skeleton({ className = "" }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={`animate-skeleton rounded-ui bg-ui-sunken ${className}`}
    />
  );
}

/** Rows shaped like ListRow (40px well + two text bars, 72px tall). */
export function SkeletonList({ rows = 4 }: { rows?: number }) {
  return (
    <div role="status" aria-label="Loading" className="space-y-3">
      {Array.from({ length: rows }, (_, i) => (
        <div
          key={i}
          className="flex min-h-[72px] items-center gap-3 rounded-ui-lg border border-ui-border bg-surface px-4 py-3 shadow-card"
        >
          <Skeleton className="h-10 w-10 shrink-0 rounded-ui" />
          <div className="min-w-0 flex-1 space-y-2">
            <Skeleton className="h-4 w-2/3" />
            <Skeleton className="h-3 w-1/3" />
          </div>
        </div>
      ))}
    </div>
  );
}

/** Square tiles shaped like the photo grid. */
export function SkeletonGrid({
  tiles = 9,
  className = "grid-cols-3 md:grid-cols-4 lg:grid-cols-5",
}: {
  tiles?: number;
  className?: string;
}) {
  return (
    <div role="status" aria-label="Loading" className={`grid gap-2 ${className}`}>
      {Array.from({ length: tiles }, (_, i) => (
        <Skeleton key={i} className="aspect-square w-full" />
      ))}
    </div>
  );
}
