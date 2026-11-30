import React from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Image, LayoutGrid, NotebookPen } from "lucide-react";
import {
  getMemberLinkInfo,
  getPortalById,
  getPortalDocuments,
  getPortalMembers,
} from "@/lib/portal";
import { getNotepadEntries } from "@/lib/notepad";
import { getPortalItems } from "@/lib/portal-items";
import {
  listRemovedDocumentsForPortal,
  purgeExpiredDocumentTombstones,
} from "@/lib/mobile-api/documents";
import DocumentsSection from "@/components/mobile/DocumentsSection";
import { getMemberViewSummary } from "@/lib/tracking";
import PeopleSection from "@/components/mobile/PeopleSection";
import RememberPortal from "@/components/mobile/RememberPortal";
import PortalPreviewLink from "@/components/mobile/PortalPreviewLink";
import type { MemberCardData } from "@/components/mobile/MemberCard";
import { resolvePersonIdsByEmails } from "@/lib/mobile-api/clients";
import { Icon } from "@/components/ui/Icon";

export const dynamic = "force-dynamic";

export default async function MobilePortalDetailPage({
  params,
  searchParams,
}: {
  params: { id: string };
  searchParams?: { new?: string };
}) {
  const portal = await getPortalById(Number(params.id));
  if (!portal) notFound();

  await purgeExpiredDocumentTombstones().catch(() => {});
  const [members, linkInfo, viewInfo, documents, removedDocs, notes, wallItems] =
    await Promise.all([
      getPortalMembers(portal.id),
      getMemberLinkInfo(portal.id),
      getMemberViewSummary(portal.id),
      getPortalDocuments(portal.id),
      listRemovedDocumentsForPortal(portal.id),
      getNotepadEntries(portal.id),
      getPortalItems(portal.id),
    ]);
  const cards: MemberCardData[] = members.map((m) => {
    const link = linkInfo.get(m.id);
    const v = viewInfo.get(m.id);
    return {
      id: m.id,
      name: m.name,
      email: m.email,
      status: m.status,
      link: {
        lastSentAt: link?.lastSentAt ?? null,
        openedAt: link?.openedAt ?? null,
        hasLink: link?.hasLink ?? false,
      },
      lastVisitedAt: v?.lastVisitedAt ?? null,
      documentsOpened: v?.documentsOpened ?? 0,
      documentsTotal: v?.documentsTotal ?? 0,
      itineraryUpdatedSinceView: v?.itineraryUpdatedSinceView ?? false,
    };
  });
  const personIds = await resolvePersonIdsByEmails(cards.map((c) => c.email));
  for (const c of cards) {
    c.personId = personIds.get(c.email.trim().toLowerCase()) ?? null;
  }

  return (
    <div>
      <RememberPortal portalId={portal.id} />
      <Link href="/m/portals" className="font-sans text-sm font-medium text-[var(--color-primary-text)] hover:underline min-h-[44px] inline-flex items-center rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
        ← Portals
      </Link>
      <h1 className="font-sans text-[20px] font-semibold leading-[26px] text-ui-text mt-2">{portal.name}</h1>
      <p className="text-sm text-ui-muted mb-4">
        {portal.isPromo
          ? "Permanent deals portal"
          : `${portal.departureDate || "—"} to ${portal.returnDate || "—"}`}
      </p>

      {searchParams?.new && (
        <p className="rounded-ui bg-green-50 border border-green-200 text-green-900 text-sm px-3 py-2 mb-4">
          Portal ready. Add your first traveler below.
        </p>
      )}

      <PortalPreviewLink
        portalId={portal.id}
        className="block bg-primary text-[var(--color-on-primary)] text-center font-sans font-medium rounded-ui px-4 py-3 mb-3 hover:opacity-90 min-h-11 transition duration-100 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
      >
        Preview what clients see
      </PortalPreviewLink>

      <div className="grid grid-cols-3 gap-2 mb-5">
        <Link
          href={`/m/portals/${portal.id}/notepad`}
          className="rounded-ui bg-surface border border-ui-border shadow-card text-center font-sans font-medium px-2 py-3 text-sm text-ui-text flex flex-col items-center gap-1.5 min-h-11 transition duration-100 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          <Icon icon={NotebookPen} size={20} className="text-[var(--color-primary-text)]" />
          Notes ({notes.length})
        </Link>
        <Link
          href={`/m/portals/${portal.id}/edit`}
          className="rounded-ui bg-surface border border-ui-border shadow-card text-center font-sans font-medium px-2 py-3 text-sm text-ui-text flex flex-col items-center gap-1.5 min-h-11 transition duration-100 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          <Icon icon={Image} size={20} className="text-[var(--color-primary-text)]" />
          Trip Details &amp; Cover
        </Link>
        <Link
          href={`/m/portals/${portal.id}/wall`}
          className="rounded-ui bg-surface border border-ui-border shadow-card text-center font-sans font-medium px-2 py-3 text-sm text-ui-text flex flex-col items-center gap-1.5 min-h-11 transition duration-100 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          <Icon icon={LayoutGrid} size={20} className="text-[var(--color-primary-text)]" />
          Wall Content ({wallItems.length})
        </Link>
      </div>

      <PeopleSection portalId={portal.id} members={cards} />

      <div className="mt-8">
        <DocumentsSection
          portalId={portal.id}
          documents={documents.map((d) => ({
            id: d.id,
            title: d.title,
            fileName: d.fileName,
            fileType: d.fileType,
            filePath: d.filePath,
            uploadedAt: d.uploadedAt,
          }))}
          removed={removedDocs}
        />
      </div>
    </div>
  );
}
