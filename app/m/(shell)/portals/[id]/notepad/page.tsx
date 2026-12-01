import React from "react";
import { notFound } from "next/navigation";
import { getPortalById } from "@/lib/portal";
import { listNotepadForMobile } from "@/lib/mobile-api/portals";
import NotepadScreen from "@/components/mobile/NotepadScreen";
import { BackLink } from "@/components/ui/BackLink";

export const dynamic = "force-dynamic";

export default async function MobileNotepadPage({
  params,
}: {
  params: { id: string };
}) {
  const portal = await getPortalById(Number(params.id));
  if (!portal || portal.deletedAt) notFound();

  const { entries, members, tags } = await listNotepadForMobile(portal.id);

  return (
    <div>
      <BackLink href={`/m/portals/${portal.id}`}>{portal.name}</BackLink>
      <h1 className="font-sans text-ui-title font-semibold text-ui-text mt-2 mb-4">Notes</h1>
      <NotepadScreen
        portalId={portal.id}
        initialEntries={entries}
        members={members}
        initialTags={tags}
      />
    </div>
  );
}
