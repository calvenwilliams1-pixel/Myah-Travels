import React from "react";
import { getStorageUsage } from "@/lib/media";

/**
 * Storage card for the phone home (parity fix slice I, 2026-12-01) —
 * the /m mirror of the desktop dashboard card: same numbers from
 * getStorageUsage, same size formatting.
 */
function formatSize(bytes: number): string {
  if (bytes === 0) return "0 MB";
  const mb = bytes / (1024 * 1024);
  if (mb >= 1024) {
    return `${(mb / 1024).toFixed(1)} GB`;
  }
  return `${mb.toFixed(1)} MB`;
}

export default async function HomeStorage() {
  const usage = await getStorageUsage();

  return (
    <div className="rounded-ui-lg border border-ui-border bg-surface p-4 shadow-card">
      <h2 className="font-sans text-ui-row font-semibold text-ui-text mb-2">
        Storage
      </h2>
      <p className="font-sans text-2xl font-bold text-info">
        {formatSize(usage.totalSize)}
      </p>
      <p className="text-ui-secondary text-ui-muted">
        {usage.totalFiles} files · {usage.mediaRows} in the library
      </p>
    </div>
  );
}
