import React from "react";
import Link from "next/link";
import { ArrowLeft, Eye, Luggage, Trash2 } from "lucide-react";
import {
  getPortals,
  getDeletedPortals,
  getPromoPortal,
  getPortalMembers,
} from "@/lib/portal";
import { getPortalActivitySummary } from "@/lib/tracking";
import { requireAuth } from "@/lib/auth";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Chip } from "@/components/ui/Chip";
import { EmptyState } from "@/components/ui/EmptyState";
import { Icon } from "@/components/ui/Icon";
import ConfirmSubmitButton from "@/components/ui/ConfirmSubmitButton";
import {
  createPromoPortalAction,
  deletePortalAction,
  restorePortalAction,
} from "./actions";

export const dynamic = "force-dynamic";

/*
 * Parity fix slice H (2026-12-01): the portals list is cards now,
 * like the /m hub — status pills, dates in words, traveller count
 * and last client visit on every card. Same portals, same order,
 * same actions (open, preview wall, delete, restore) with the
 * same confirm wording; only the layout changed. The date/ago
 * helpers mirror the /m portals page word for word.
 */

function fmtDate(iso: string | null): string {
  if (!iso) return "";
  return new Date(iso + "T00:00:00Z").toLocaleDateString("en-CA", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

function fmtAgo(iso: string | null): string {
  if (!iso) return "No client visits yet";
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);
  if (days < 1) return "Client visited today";
  if (days === 1) return "Client visited yesterday";
  if (days < 30) return `Client visited ${days} days ago`;
  return `Client visited ${new Date(iso).toLocaleDateString("en-CA", {
    month: "short",
    day: "numeric",
    timeZone: "America/Toronto",
  })}`;
}

function datesLine(portal: any): string {
  if (portal.isPromo) return "Permanent deals portal";
  if (portal.departureDate || portal.returnDate) {
    return `${fmtDate(portal.departureDate) || "—"} to ${fmtDate(portal.returnDate) || "—"}`;
  }
  return "No dates yet";
}

export default async function PortalsPage({
  searchParams,
}: {
  searchParams: { show?: string };
}) {
  await requireAuth();

  const showDeleted = searchParams.show === "deleted";
  const portalRows = showDeleted
    ? await getDeletedPortals()
    : await getPortals({ includeArchived: true });
  const promoPortal = showDeleted ? null : await getPromoPortal();

  // Traveller count + last client visit per card — the same two
  // helpers the /m hub cards read.
  const portals = await Promise.all(
    portalRows.map(async (portal: any) => {
      const [members, activity] = await Promise.all([
        getPortalMembers(portal.id),
        getPortalActivitySummary(portal.id),
      ]);
      return {
        ...portal,
        memberCount: members.length,
        lastActivityAt: activity.lastActivityAt,
      };
    })
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-2xl font-semibold">
            {showDeleted ? "Deleted Portals" : "Client Portals"}
          </h2>
          {!showDeleted && (
            <p className="text-sm text-gray-500 mt-1">
              Manage trip portals. Deleted portals can be restored from the
              Deleted view.
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-3">
          {showDeleted ? (
            <Link href="/admin/portals">
              <Button variant="ghost" icon={ArrowLeft} className="whitespace-nowrap">Back to Active</Button>
            </Link>
          ) : (
            <>
              <Link href="/admin/portals?show=deleted">
                <Button variant="ghost" className="whitespace-nowrap">View Deleted</Button>
              </Link>
              <Link href="/admin/portals/new">
                <Button className="whitespace-nowrap">+ New Portal</Button>
              </Link>
            </>
          )}
        </div>
      </div>

      {!showDeleted &&
        (promoPortal ? (
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-gray-600">
                <span className="font-medium text-gray-900">
                  Promo portal:
                </span>{" "}
                {promoPortal.name} — permanent, for potential clients. Its
                access links never expire.
              </p>
              <Link href={`/admin/portals/${promoPortal.id}`}>
                <Button variant="secondary" size="sm">
                  Open promo portal
                </Button>
              </Link>
            </div>
          </Card>
        ) : (
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-gray-600">
                <span className="font-medium text-gray-900">
                  No promo portal yet.
                </span>{" "}
                A promo portal is a permanent portal for potential clients —
                post documents, promos and a sample itinerary, add emails,
                and their access links never expire.
              </p>
              <form action={createPromoPortalAction}>
                <Button size="sm" type="submit">
                  Create promo portal
                </Button>
              </form>
            </div>
          </Card>
        ))}

      {portals.length === 0 ? (
        <Card padding="none">
          {showDeleted ? (
            <EmptyState icon={Trash2} title="No deleted portals." />
          ) : (
            <EmptyState
              icon={Luggage}
              tone="amber"
              title="No portals yet. Create your first one above."
              action={
                <Link href="/admin/portals/new">
                  <Button>New portal</Button>
                </Link>
              }
            />
          )}
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {portals.map((portal: any) => (
            <Card
              key={portal.id}
              className={
                !showDeleted && !portal.isActive ? "bg-gray-50 opacity-80" : ""
              }
            >
              <div className="flex items-start justify-between gap-2">
                {showDeleted ? (
                  <span className="font-medium text-gray-700">{portal.name}</span>
                ) : (
                  <Link
                    href={`/admin/portals/${portal.id}`}
                    className="font-medium hover:text-primary"
                  >
                    {portal.name}
                  </Link>
                )}
                <span className="flex shrink-0 flex-wrap justify-end gap-1.5">
                  {portal.isPromo && (
                    <Chip tone="brand" dot>
                      Promo
                    </Chip>
                  )}
                  {showDeleted ? (
                    <Chip tone="danger">Deleted</Chip>
                  ) : (
                    <Chip tone={portal.isActive ? "success" : "neutral"} dot={portal.isActive}>
                      {portal.isActive ? "Active" : "Archived"}
                    </Chip>
                  )}
                </span>
              </div>
              <p className="text-sm text-gray-500 mt-1">{datesLine(portal)}</p>
              {showDeleted ? (
                <p className="text-xs text-gray-500 mt-2">
                  Deleted:{" "}
                  {portal.deletedAt
                    ? new Date(portal.deletedAt).toLocaleDateString()
                    : "—"}
                </p>
              ) : (
                <p className="text-xs text-gray-500 mt-2">
                  {portal.memberCount} traveller{portal.memberCount === 1 ? "" : "s"}
                  {" · "}
                  {fmtAgo(portal.lastActivityAt)}
                </p>
              )}
              <div className="flex flex-wrap items-center gap-2 mt-4">
                {showDeleted ? (
                  <form action={restorePortalAction}>
                    <input type="hidden" name="portalId" value={portal.id} />
                    <Button variant="secondary" type="submit" className="min-h-[44px]">
                      Restore
                    </Button>
                  </form>
                ) : (
                  <>
                    <Link href={`/admin/portals/${portal.id}`}>
                      <Button variant="secondary" className="min-h-[44px]">
                        Open portal
                      </Button>
                    </Link>
                    <Link
                      href={`/admin/portals/${portal.id}/preview`}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <Button variant="ghost" icon={Eye} className="min-h-[44px]">
                        Preview wall
                      </Button>
                    </Link>
                    <form action={deletePortalAction} className="inline">
                      <input type="hidden" name="portalId" value={portal.id} />
                      <ConfirmSubmitButton
                        confirmMessage={`Delete portal "${portal.name}"? It can be restored from the Deleted view.`}
                        title="Delete portal"
                        className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-red-200 px-3 text-sm font-medium text-red-700 transition-colors hover:bg-red-50 focus:outline-none focus:ring-2 focus:ring-red-500 focus:ring-offset-2 disabled:opacity-50"
                      >
                        <Icon icon={Trash2} size={16} />
                        Delete
                      </ConfirmSubmitButton>
                    </form>
                  </>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
