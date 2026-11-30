import React from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  getMemberLinkInfo,
  getPortalById,
  getPortalDocuments,
  getPortalMembers,
} from "@/lib/portal";
import {
  listRemovedDocumentsForPortal,
  purgeExpiredDocumentTombstones,
} from "@/lib/mobile-api/documents";
import DocumentsSection from "@/components/mobile/DocumentsSection";
import { getMemberViewSummary } from "@/lib/tracking";
import PeopleSection from "@/components/mobile/PeopleSection";
import RememberPortal from "@/components/mobile/RememberPortal";
import type { MemberCardData } from "@/components/mobile/MemberCard";

export const dynamic = "force-dynamic";

export default async function MobilePortalDetailPage({
  params,
}: {
  params: { id: string };
}) {
  const portal = await getPortalById(Number(params.id));
  if (!portal) notFound();

  await purgeExpiredDocumentTombstones().catch(() => {});
  const [members, linkInfo, viewInfo, documents, removedDocs] = await Promise.all([
    getPortalMembers(portal.id),
    getMemberLinkInfo(portal.id),
    getMemberViewSummary(portal.id),
    getPortalDocuments(portal.id),
    listRemovedDocumentsForPortal(portal.id),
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

  return (
    <div>
      <RememberPortal portalId={portal.id} />
      <Link href="/m/people" className="text-sm text-primary hover:underline">
        ← People
      </Link>
      <h1 className="text-xl font-semibold mt-2">{portal.name}</h1>
      <p className="text-sm text-gray-500 mb-4">
        {portal.isPromo
          ? "Permanent deals portal"
          : `${portal.departureDate || "—"} to ${portal.returnDate || "—"}`}
      </p>

      <Link
        href={`/m/portals/${portal.id}/preview`}
        className="block bg-primary text-white text-center font-medium rounded-lg px-4 py-3 mb-5 hover:opacity-90"
      >
        Preview what clients see
      </Link>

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
