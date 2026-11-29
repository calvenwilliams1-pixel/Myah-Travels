import React from "react";
import Link from "next/link";
import { getPortals, getDeletedPortals, getPromoPortal } from "@/lib/portal";
import { requireAuth } from "@/lib/auth";
import { Table } from "@/components/ui/Table";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import ConfirmSubmitButton from "@/components/ui/ConfirmSubmitButton";
import {
  archivePortalAction,
  createPromoPortalAction,
  deletePortalAction,
  restorePortalAction,
} from "./actions";

export const dynamic = "force-dynamic";

export default async function PortalsPage({
  searchParams,
}: {
  searchParams: { show?: string };
}) {
  await requireAuth();

  const showDeleted = searchParams.show === "deleted";
  const portals = showDeleted
    ? await getDeletedPortals()
    : await getPortals({ includeArchived: true });
  const promoPortal = showDeleted ? null : await getPromoPortal();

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
              <Button variant="ghost" className="whitespace-nowrap">← Back to Active</Button>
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

      <Card padding="none">
        {/* Phone view: one row-card per portal instead of the
            sideways-scrolling table. */}
        <div className="sm:hidden">
          {portals.length === 0 ? (
            <p className="text-sm text-gray-500 text-center py-8">
              {showDeleted ? "No deleted portals." : "No portals yet."}
            </p>
          ) : (
            portals.map((portal: any) => (
              <div
                key={portal.id}
                className={`border-b border-gray-100 last:border-0 p-4 ${
                  !showDeleted && !portal.isActive ? "bg-gray-50 opacity-80" : ""
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  {showDeleted ? (
                    <span className="font-medium text-gray-700">{portal.name}</span>
                  ) : (
                    <span>
                      <Link
                        href={`/admin/portals/${portal.id}`}
                        className="font-medium hover:text-primary"
                      >
                        {portal.name}
                      </Link>
                      {portal.isPromo && (
                        <span className="ml-2 rounded-full bg-accent/15 px-2 py-0.5 text-xs font-medium text-accent-dark">
                          Promo
                        </span>
                      )}
                    </span>
                  )}
                  {!showDeleted && (
                    <span
                      className={`px-2 py-1 rounded-full text-xs font-medium whitespace-nowrap ${
                        portal.isActive
                          ? "bg-success/10 text-success"
                          : "bg-gray-100 text-gray-600"
                      }`}
                    >
                      {portal.isActive ? "Active" : "Archived"}
                    </span>
                  )}
                </div>
                <p className="text-sm text-gray-500 mt-1">
                  Departure: {portal.departureDate || "—"} · Return:{" "}
                  {portal.returnDate || "—"}
                  {showDeleted &&
                    ` · Deleted: ${
                      portal.deletedAt
                        ? new Date(portal.deletedAt).toLocaleDateString()
                        : "—"
                    }`}
                </p>
                <div className="flex items-center gap-3 mt-2">
                  {showDeleted ? (
                    <form action={restorePortalAction}>
                      <input type="hidden" name="portalId" value={portal.id} />
                      <Button variant="secondary" size="sm" type="submit">
                        Restore
                      </Button>
                    </form>
                  ) : (
                    <>
                      <Link
                        href={`/admin/portals/${portal.id}/preview`}
                        target="_blank"
                        rel="noopener noreferrer"
                        title="Preview wall"
                        aria-label="Preview wall"
                        className="text-gray-500 hover:text-primary text-base"
                      >
                        👁
                      </Link>
                      <form action={deletePortalAction} className="inline">
                        <input type="hidden" name="portalId" value={portal.id} />
                        <ConfirmSubmitButton
                          confirmMessage={`Delete portal "${portal.name}"? It can be restored from the Deleted view.`}
                          title="Delete portal"
                          className="text-gray-500 hover:text-red-600 text-base"
                        >
                          🗑
                        </ConfirmSubmitButton>
                      </form>
                    </>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
        <div className="hidden sm:block">
        <Table
          columns={
            showDeleted
              ? [
                  {
                    header: "Name",
                    accessor: (portal: any) => (
                      <span className="font-medium text-gray-700">
                        {portal.name}
                      </span>
                    ),
                  },
                  {
                    header: "Departure",
                    accessor: (portal: any) => portal.departureDate || "—",
                  },
                  {
                    header: "Return",
                    accessor: (portal: any) => portal.returnDate || "—",
                  },
                  {
                    header: "Deleted",
                    accessor: (portal: any) =>
                      portal.deletedAt
                        ? new Date(portal.deletedAt).toLocaleDateString()
                        : "—",
                  },
                  {
                    header: "Actions",
                    accessor: (portal: any) => (
                      <form action={restorePortalAction}>
                        <input type="hidden" name="portalId" value={portal.id} />
                        <Button variant="secondary" size="sm" type="submit">
                          Restore
                        </Button>
                      </form>
                    ),
                  },
                ]
              : [
                  {
                    header: "Name",
                    accessor: (portal: any) => (
                      <>
                        <Link
                          href={`/admin/portals/${portal.id}`}
                          className="font-medium hover:text-primary"
                        >
                          {portal.name}
                        </Link>
                        {portal.isPromo && (
                          <span className="ml-2 rounded-full bg-accent/15 px-2 py-0.5 text-xs font-medium text-accent-dark">
                            Promo
                          </span>
                        )}
                      </>
                    ),
                  },
                  {
                    header: "Departure",
                    accessor: (portal: any) => portal.departureDate || "—",
                  },
                  {
                    header: "Return",
                    accessor: (portal: any) => portal.returnDate || "—",
                  },
                  {
                    header: "Status",
                    accessor: (portal: any) => (
                      <span
                        className={`px-2 py-1 rounded-full text-xs font-medium ${
                          portal.isActive
                            ? "bg-success/10 text-success"
                            : "bg-gray-100 text-gray-600"
                        }`}
                      >
                        {portal.isActive ? "Active" : "Archived"}
                      </span>
                    ),
                  },
                  {
                    header: "Actions",
                    accessor: (portal: any) => (
                      <div className="flex items-center gap-2">
                        <Link
                          href={`/admin/portals/${portal.id}/preview`}
                          target="_blank"
                          rel="noopener noreferrer"
                          title="Preview wall"
                          aria-label="Preview wall"
                          className="text-gray-500 hover:text-primary text-base"
                        >
                          👁
                        </Link>
                        <form
                          action={deletePortalAction}
                          className="inline"
                        >
                          <input
                            type="hidden"
                            name="portalId"
                            value={portal.id}
                          />
                          <ConfirmSubmitButton
                            confirmMessage={`Delete portal "${portal.name}"? It can be restored from the Deleted view.`}
                            title="Delete portal"
                            className="text-gray-500 hover:text-red-600 text-base"
                          >
                            🗑
                          </ConfirmSubmitButton>
                        </form>
                      </div>
                    ),
                  },
                ]
          }
          data={portals}
          keyExtractor={(portal: any) => portal.id}
          rowClassName={(portal: any) =>
            portal.isActive ? "" : "bg-gray-50 opacity-80"
          }
          emptyMessage={
            showDeleted ? "No deleted portals." : "No portals yet."
          }
        />
        </div>
      </Card>
    </div>
  );
}
