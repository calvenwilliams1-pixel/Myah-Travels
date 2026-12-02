import React from "react";
import { getRecentActivity } from "@/lib/logging";
import { formatActivityDetails } from "@/lib/logging/format";

/**
 * Recent activity for the phone home (parity fix slice I, 2026-12-01)
 * — the /m mirror of the desktop dashboard card. Same data, same
 * human formatter (never raw JSON). The time label adds the weekday
 * once an entry is no longer from today, so a phone glance still
 * says when.
 */
function whenLabel(createdAt: string | null): string {
  if (!createdAt) return "--";
  const d = new Date(createdAt);
  if (Number.isNaN(d.getTime())) return "--";
  const time = d.toLocaleTimeString("en-US", {
    hour: "2-digit",
    minute: "2-digit",
  });
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) return time;
  return `${d.toLocaleDateString("en-US", { weekday: "short" })} ${time}`;
}

export default async function HomeActivity() {
  const activities = await getRecentActivity(10);

  return (
    <div className="rounded-ui-lg border border-ui-border bg-surface p-4 shadow-card">
      <h2 className="font-sans text-ui-row font-semibold text-ui-text mb-3">
        Recent activity
      </h2>
      {activities.length === 0 ? (
        <p className="text-ui-secondary text-ui-muted">No activity yet.</p>
      ) : (
        <ul className="space-y-2">
          {activities.map((activity) => (
            <li
              key={activity.id}
              className="flex items-start gap-2 text-ui-secondary text-ui-muted"
            >
              <span className="shrink-0 text-ui-subtle">
                {whenLabel(activity.createdAt)}
              </span>
              <span className="min-w-0 truncate">
                {formatActivityDetails(
                  activity.details,
                  activity.actionType,
                  activity.entityType
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
