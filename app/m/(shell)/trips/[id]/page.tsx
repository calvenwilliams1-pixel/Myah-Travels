import React from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getItineraryForMobile, MobileApiError } from "@/lib/mobile-api";
import { getItineraryById, getSectionsForItinerary, getStaysForSection } from "@/lib/itineraries";
import {
  getMemberLinkInfo,
  getPortalDocuments,
  getPortalMembers,
} from "@/lib/portal";
import { getMemberViewSummary } from "@/lib/tracking";
import {
  listRemovedDocumentsForPortal,
  purgeExpiredDocumentTombstones,
} from "@/lib/mobile-api/documents";
import DayScreen from "@/components/mobile/DayScreen";
import LookSection from "@/components/mobile/LookSection";
import SectionsSection from "@/components/mobile/SectionsSection";
import { getTripChecksForMobile } from "@/lib/mobile-api/itinerary-tools";
import { themePacksEnabled } from "@/lib/theme/packs";
import StaysSection from "@/components/mobile/StaysSection";
import PeopleSection from "@/components/mobile/PeopleSection";
import DocumentsSection from "@/components/mobile/DocumentsSection";
import RememberPortal from "@/components/mobile/RememberPortal";
import BookingSheetTripButton from "@/components/mobile/BookingSheetTripButton";
import type { MemberCardData } from "@/components/mobile/MemberCard";
import type { StayCardData } from "@/components/mobile/StaySheet";
import { BackLink } from "@/components/ui/BackLink";

export const dynamic = "force-dynamic";

/**
 * Trip hub: Plan · Stays · People · Documents on one scroll, with a
 * sticky jump bar. People and Documents come from the trip's portal.
 */
export default async function MobileTripPage({
  params,
}: {
  params: { id: string };
}) {
  const itineraryId = Number(params.id);
  let payload;
  try {
    payload = await getItineraryForMobile(itineraryId);
  } catch (err) {
    if (err instanceof MobileApiError && err.status === 404) notFound();
    throw err;
  }
  // Advisory trip checks for the first paint (slice D); the day
  // screen refreshes them with every refetch.
  const checks = await getTripChecksForMobile(itineraryId).catch(() => null);

  const itinerary = await getItineraryById(itineraryId);
  const portalId = itinerary?.portalId ?? null;

  const sections = await getSectionsForItinerary(itineraryId);
  const staysNested = await Promise.all(sections.map((s) => getStaysForSection(s.id)));
  const stays: StayCardData[] = staysNested.flat().map((s) => ({
    id: s.id,
    sectionId: s.sectionId,
    hotelName: s.hotelName,
    kind: s.kind,
    checkInDate: s.checkInDate,
    checkOutDate: s.checkOutDate,
    checkInTime: s.checkInTime,
    checkOutTime: s.checkOutTime,
    address: s.address,
    notes: s.notes,
    mealPlan: s.mealPlan,
    transfersIncluded: s.transfersIncluded,
    transfersNote: s.transfersNote,
    cruiseLine: s.cruiseLine,
    cabin: s.cabin,
    deck: s.deck,
    embarkPort: s.embarkPort,
    disembarkPort: s.disembarkPort,
    resortBrand: s.resortBrand,
    imagePath: s.imagePath,
    imageAlt: s.imageAlt,
  }));

  let cards: MemberCardData[] = [];
  let documents: Awaited<ReturnType<typeof getPortalDocuments>> = [];
  let removedDocs: Awaited<ReturnType<typeof listRemovedDocumentsForPortal>> = [];
  if (portalId !== null) {
    await purgeExpiredDocumentTombstones().catch(() => {});
    const [members, linkInfo, viewInfo, docs, removed] = await Promise.all([
      getPortalMembers(portalId),
      getMemberLinkInfo(portalId),
      getMemberViewSummary(portalId),
      getPortalDocuments(portalId),
      listRemovedDocumentsForPortal(portalId),
    ]);
    documents = docs;
    removedDocs = removed;
    cards = members.map((m) => {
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
        offlineReadyAt: v?.offlineReadyAt ?? null,
      };
    });
  }

  const firstDate = payload.days[0]?.date ?? new Date().toISOString().slice(0, 10);

  return (
    <div className="mx-auto w-full max-w-[640px]">
      {portalId !== null && <RememberPortal portalId={portalId} />}
      <BackLink href="/m/trips">Trips</BackLink>
      <h1 className="font-sans text-ui-title font-semibold text-ui-text mt-2 mb-3">{payload.itinerary.title}</h1>

      <nav
        aria-label="Trip sections"
        className="sticky top-14 z-30 bg-canvas -mx-4 px-4 py-2 flex gap-2 overflow-x-auto"
      >
        {[
          ["#plan", "Plan"],
          ["#parts", "Parts"],
          ["#stays", "Stays"],
          ...(portalId !== null
            ? [
                ["#people", "People"],
                ["#documents", "Documents"],
              ]
            : []),
          ["#look", "Look"],
        ].map(([href, label]) => (
          <a
            key={href}
            href={href}
            className="whitespace-nowrap rounded-full border border-ui-border-strong bg-surface px-4 min-h-11 inline-flex items-center font-sans text-ui-secondary font-medium text-ui-text transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            {label}
          </a>
        ))}
        <BookingSheetTripButton itineraryId={itineraryId} variant="pill" />
        {portalId !== null && (
          <Link
            href={`/m/portals/${portalId}/preview`}
            className="whitespace-nowrap rounded-full border border-primary bg-primary px-4 min-h-11 inline-flex items-center font-sans text-ui-secondary font-medium text-[var(--color-on-primary)] transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            Preview
          </Link>
        )}
      </nav>

      <section id="plan" className="scroll-mt-28">
        <DayScreen initial={{ ...payload, checks }} />
      </section>

      <section id="parts" className="scroll-mt-28 mt-12">
        <SectionsSection itineraryId={itineraryId} />
      </section>

      <section id="stays" className="scroll-mt-28 mt-12">
        <StaysSection itineraryId={itineraryId} stays={stays} defaultCheckIn={firstDate} revision={payload.itinerary.revision} />
      </section>

      {portalId !== null && (
        <>
          <section id="people" className="scroll-mt-28 mt-12">
            <PeopleSection portalId={portalId} members={cards} />
          </section>
          <section id="documents" className="scroll-mt-28 mt-12">
            <DocumentsSection
              portalId={portalId}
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
          </section>
        </>
      )}

      <section id="look" className="scroll-mt-28 mt-12">
        <LookSection
          itineraryId={itineraryId}
          themePack={itinerary?.themePack ?? null}
          themeArt={itinerary?.themeArt ?? null}
          themePreset={itinerary?.themePreset ?? null}
          fontPairing={itinerary?.fontPairing ?? null}
          timezone={itinerary?.timezone ?? null}
          packsEnabled={themePacksEnabled()}
        />
      </section>
    </div>
  );
}
