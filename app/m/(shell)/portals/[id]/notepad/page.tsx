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
        className="font-sans text-sm font-medium text-[var(--color-primary-text)] hover:underline min-h-[44px] inline-flex items-center rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
      >
        ← {portal.name}
      </Link>
      <h1 className="font-sans text-[20px] font-semibold leading-[26px] text-ui-text mt-2 mb-4">Notes</h1>
      <NotepadScreen
        portalId={portal.id}
        initialEntries={entries}
        members={members}
        initialTags={tags}
      />
    </div>
  );
}
