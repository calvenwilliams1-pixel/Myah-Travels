import React from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getPortalById } from "@/lib/portal";
import { listNotepadForMobile } from "@/lib/mobile-api/portals";
import NotepadScreen from "@/components/mobile/NotepadScreen";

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
      <Link
        href={`/m/portals/${portal.id}`}
        className="text-sm text-primary hover:underline"
      >
        ← {portal.name}
      </Link>
      <h1 className="text-xl font-semibold mt-2 mb-4">Notes</h1>
      <NotepadScreen
        portalId={portal.id}
        initialEntries={entries}
        members={members}
        initialTags={tags}
      />
    </div>
  );
}
