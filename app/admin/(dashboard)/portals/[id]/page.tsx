import React from "react";
import Link from "next/link";
import { getPortalById, getPortalMembers, getMemberLinkInfo } from "@/lib/portal";
import { getMemberViewSummary } from "@/lib/tracking";
import { requireAuth } from "@/lib/auth";
import { Card } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { Button } from "@/components/ui/Button";
import { addMemberAction, removeMemberAction, sendMagicLinksAction, sendSelectedMagicLinksAction, archivePortalAction, deletePortalAction, unbanMemberAction } from "../actions";
import AddMemberForm from "@/components/admin/portals/AddMemberForm";
import MembersManager from "@/components/admin/portals/MembersManager";
import PortalTabs from "@/components/admin/portals/PortalTabs";

export const dynamic = "force-dynamic";

export default async function PortalDetailPage({
  params,
  searchParams,
}: {
  params: { id: string };
  searchParams?: { success?: string; notice?: string; error?: string };
}) {
  await requireAuth();

  const portal = await getPortalById(Number(params.id));
  const members = await getPortalMembers(Number(params.id));
  const linkInfo = await getMemberLinkInfo(Number(params.id));
  const viewInfo = await getMemberViewSummary(Number(params.id));

  if (!portal) {
    return <div>Portal not found</div>;
  }

  const memberRows = members.map((m) => ({
    id: m.id,
    name: m.name,
    email: m.email,
    status: m.status,
    banReason: m.banReason,
    personId: m.personId,
    link: linkInfo.get(m.id) ?? null,
    views: viewInfo.get(m.id) ?? null,
  }));

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-2xl font-semibold">{portal.name}</h2>
          {portal.isPromo ? (
            <p className="text-sm text-gray-500">
              Promo portal — permanent, for potential clients. Access links
              never expire.
            </p>
          ) : (
            <p className="text-sm text-gray-500">
              Departure: {portal.departureDate || "—"} · Return: {portal.returnDate || "—"}
            </p>
          )}
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {/* Navigation group */}
          <Link href={`/admin/portals/${portal.id}/itinerary`}>
            <Button variant="secondary" size="sm">Itinerary</Button>
          </Link>
          <Link href={`/admin/portals/${portal.id}/notepad`}>
            <Button variant="secondary" size="sm">Notepad</Button>
          </Link>
          <Link href={`/admin/portals/${portal.id}/preview`} target="_blank" rel="noopener noreferrer">
            <Button variant="secondary" size="sm">Preview Wall ↗</Button>
          </Link>

          <span className="hidden sm:block w-px h-6 bg-gray-200 mx-2" />

          {/* Primary action */}
          <Link href={`/admin/portals/${portal.id}/edit`}>
            <Button size="sm">Edit Wall</Button>
          </Link>

          <span className="hidden sm:block w-px h-6 bg-gray-200 mx-2" />

          {/* Danger group */}
          <form action={archivePortalAction}>
            <input type="hidden" name="portalId" value={portal.id} />
            <Button variant="secondary" size="sm" type="submit">Archive</Button>
          </form>
          <form action={deletePortalAction}>
            <input type="hidden" name="portalId" value={portal.id} />
            <Button variant="danger" size="sm" type="submit">Delete</Button>
          </form>
        </div>
      </div>

      <PortalTabs portalId={portal.id} />

      {searchParams?.success && (
        <div role="status" className="rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-800">
          {searchParams.success}
        </div>
      )}
      {searchParams?.notice && (
        <div role="status" className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          {searchParams.notice}
        </div>
      )}
      {searchParams?.error && (
        <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {searchParams.error}
        </div>
      )}

      <Card>
        <h3 className="font-semibold mb-4">Members ({members.length})</h3>
        <AddMemberForm portalId={portal.id} action={addMemberAction} />
        <MembersManager
          portalId={portal.id}
          members={memberRows}
          sendSelectedAction={sendSelectedMagicLinksAction}
          sendAllAction={sendMagicLinksAction}
          removeAction={removeMemberAction}
          unbanAction={unbanMemberAction}
        />
      </Card>

    </div>
  );
}
