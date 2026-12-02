import React from "react";
import { resolveReferenceLabel } from "@/lib/itineraries/referenceTypes";
import { resolveSectionTimezone, globalDayNumbers } from "@/lib/itineraries/derive";
import { getPalette } from "@/lib/theme/palettes";
import { palettePairings } from "@/lib/theme/pairings";
import { fontPairingOverrideVars } from "@/lib/theme/font-pairings";
import { resolveTheme } from "@/lib/theme/packs";
import {
  CoverHorizon,
  DividerRule,
  EmptyDayGlyph,
  SignOff,
} from "@/components/theme/ThemeArtDevices";
import { computeConnectionGaps, legCrossesDate } from "@/lib/itineraries/legMath";
import { stayKindIcon, staySleepName, staySubline } from "@/lib/itineraries/stayDisplay";
import { tripSummaryStrip } from "@/lib/itineraries/tripSummary";
import PrintButton from "./PrintButton";
import CardPhoto from "./CardPhoto";
import {
  isValidPhotoPath,
  photoVariantPath,
  type PhotoUrls,
} from "@/lib/itinerary-photos-shared";

interface Segment {
  id: number;
  type: string;
  startTime: string | null;
  endTime: string | null;
  title: string;
  location: string | null;
  instructions: string | null;
  confirmation: string | null;
  referenceType: string | null;
  referenceLabel: string | null;
  departureAirport: string | null;
  arrivalAirport: string | null;
  departureDatetime: string | null;
  arrivalDatetime: string | null;
  airline: string | null;
  flightNumber: string | null;
  isHighlighted: boolean | null;
  legs?: TravelLeg[];
  /** Optional card photo (0040). `photo` is resolved server-side
   * (existence-checked); absent/null = no strip. */
  imagePath?: string | null;
  imageAlt?: string | null;
  photo?: PhotoUrls | null;
}

interface TravelLeg {
  id: number;
  segmentId: number;
  legOrder: number;
  travelMode: string;
  origin: string | null;
  destination: string | null;
  departureAt: string | null;
  arrivalAt: string | null;
  originTimezone: string | null;
  destinationTimezone: string | null;
  operator: string | null;
  identifier: string | null;
  reference: string | null;
}

interface ItineraryBlock {
  id: number;
  itineraryId: number;
  sectionId: number | null;
  dayId: number | null;
  blockType: string;
  slot: string;
  position: number | null;
  imageUrl: string | null;
  imageAlt: string | null;
  textContent: string | null;
  variant: string | null;
  size: string;
  paletteOverride: string | null;
}

interface Day {
  id: number;
  date: string;
  dayNumber: number;
  title: string | null;
  segments: Segment[];
  blocks?: ItineraryBlock[];
}

interface Stay {
  id: number;
  hotelName: string;
  address: string | null;
  checkInDate: string;
  checkOutDate: string;
  checkInTime: string | null;
  checkOutTime: string | null;
  kind: string;
  cruiseLine: string | null;
  cabin: string | null;
  deck: string | null;
  embarkPort: string | null;
  disembarkPort: string | null;
  resortBrand: string | null;
  mealPlan: string | null;
  transfersIncluded: boolean | null;
  transfersNote: string | null;
  imagePath?: string | null;
  imageAlt?: string | null;
  photo?: PhotoUrls | null;
}

interface Section {
  id: number;
  title: string;
  baseCity: string | null;
  startDate: string | null;
  endDate: string | null;
  themePresetOverride: string | null;
  /** Section timezone (IANA); null/absent = inherit the itinerary's. */
  timezone?: string | null;
  days: Day[];
  stays: Stay[];
}

interface Itinerary {
  id: number;
  title: string;
  themePreset: string | null;
  /** Per-itinerary font pairing; null/absent = site font. */
  fontPairing?: string | null;
  /** Theme pack slug (lib/theme/packs.ts); null/absent = Classic. */
  themePack?: string | null;
  /** theme_art JSON overrides; null/absent = pack defaults. */
  themeArt?: string | null;
  /** Itinerary timezone (IANA); sections may override it. */
  timezone?: string | null;
  /** Last direct edit stamp (ISO); null/absent = no stamp shown. */
  updatedAt?: string | null;
  sections: Section[];
}

interface ItineraryViewProps {
  itinerary: Itinerary;
  portalSlug: string;
  mode?: "client" | "admin-preview";
  portalId?: number;
  sitePalette: { primary: string; accent: string };
  /** Portal hero image, used as the cover photo when set (Pass 2a). */
  coverImage?: string | null;
}

function resolveThemePalette(
  section: Section,
  itineraryTheme: string | null,
  packPaletteName: string | null,
  sitePalette: { primary: string; accent: string }
): { primary: string; accent: string } {
  if (section.themePresetOverride) {
    const p = getPalette(section.themePresetOverride);
    if (p) return { primary: p.primary, accent: p.accent };
  }
  if (itineraryTheme) {
    const p = getPalette(itineraryTheme);
    if (p) return { primary: p.primary, accent: p.accent };
  }
  // Theme-pack palette sits between explicit choices and the site
  // default in the cascade; null (Classic) changes nothing.
  if (packPaletteName) {
    const p = getPalette(packPaletteName);
    if (p) return { primary: p.primary, accent: p.accent };
  }
  return sitePalette;
}

const SEGMENT_STYLES: Record<string, { bg: string; border: string; icon: string; label: string }> = {
  activity: { bg: "bg-primary/5", border: "border-primary/20", icon: "🎯", label: "Activity" },
  travel: { bg: "bg-info/5", border: "border-info/20", icon: "✈️", label: "Travel" },
  meal: { bg: "bg-warning/5", border: "border-warning/20", icon: "🍽️", label: "Meal" },
  free_day: { bg: "bg-gray-50", border: "border-gray-200", icon: "🌴", label: "Free Day" },
};

export default function ItineraryView({ itinerary, portalSlug, mode = "client", portalId, sitePalette, coverImage }: ItineraryViewProps) {
  // Cover header (Pass 2a): the trip's palette governs this surface
  // (brand governs site chrome — the two never mix on one surface).
  // The band shade comes from the pairing table, so white text on it
  // always meets the 4.5:1 floor; a cover photo gets the hero rules
  // (veil + scrim) instead.
  const theme = resolveTheme(itinerary);
  const coverTheme = itinerary.sections[0]
    ? resolveThemePalette(itinerary.sections[0], itinerary.themePreset, theme.packPaletteName, sitePalette)
    : (getPalette(itinerary.themePreset) ?? getPalette(theme.packPaletteName) ?? sitePalette);
  const coverPairings = palettePairings({
    name: "cover",
    primary: coverTheme.primary,
    accent: coverTheme.accent,
  });
  // Cover photo: served as a plain <img> (no optimizer) so the
  // offline PWA caches exactly one URL per image. Itinerary-photo
  // covers use the pre-derived 1100px WebP variant directly.
  const coverRelPath = coverImage
    ? coverImage.startsWith("/api/uploads/")
      ? coverImage.slice("/api/uploads/".length)
      : coverImage.startsWith("/")
        ? null
        : coverImage
    : null;
  const coverSrc = coverImage
    ? coverRelPath && isValidPhotoPath(coverRelPath)
      ? `/api/uploads/${photoVariantPath(coverRelPath)}`
      : coverImage.startsWith("/")
        ? coverImage
        : `/api/uploads/${coverImage}`
    : null;
  const summary = tripSummaryStrip(itinerary.sections);
  const totalDays = itinerary.sections.reduce((sum, s) => sum + s.days.length, 0);
  // Display numbers are GLOBAL, BY DATE (M1) — the same numbers
  // glance and day-by-day show. The stored per-section dayNumber
  // restarts at 1 per section and stays an editing artifact; it is
  // only a fallback here if a day somehow has no derived number.
  const dayNumbers = globalDayNumbers(itinerary);

  return (
    <div
      className="itinerary-print font-sans min-h-screen bg-gray-50 print:bg-white"
      style={fontPairingOverrideVars(itinerary.fontPairing ?? theme.packFontPairingId)}
    >
      {mode === "admin-preview" && (
        <div className="bg-gray-900 text-white px-6 py-3 flex items-center justify-between print:hidden">
          <span className="text-sm font-medium">Admin Preview — this is what your client sees.</span>
          <a
            href={`/admin/portals`}
            className="text-sm text-gray-300 hover:text-white"
          >
            ← Back to Admin
          </a>
        </div>
      )}

      {/* Print header — hidden on screen */}
      <div className="hidden print:block px-6 py-4 border-b border-gray-200">
        <p className="text-xs text-gray-600">
          Printed {new Date().toLocaleString()} · View latest online: /portal/{portalSlug}/itinerary/{itinerary.id}
        </p>
      </div>

      {/* Screen header */}
      <div className="bg-white border-b border-gray-200 print:border-0 sticky top-0 z-10">
        <div className="max-w-4xl mx-auto px-4 py-4 flex items-center justify-between">
          <a
            href={
              mode === "admin-preview" && portalId
                ? `/admin/portals/${portalId}/preview`
                : `/portal/${portalSlug}`
            }
            className="text-sm text-gray-600 hover:text-primary print:hidden"
          >
            ← Back to wall
          </a>
          <PrintButton />
        </div>
      </div>

      <div className="max-w-5xl mx-auto px-4 py-8">
        <div className="cover-page relative overflow-hidden rounded-2xl mb-10 print:rounded-none print:border print:border-gray-300">
          {coverSrc ? (
            <>
              <img
                src={coverSrc}
                alt=""
                className="absolute inset-0 w-full h-full object-cover print:hidden"
              />
              <div className="absolute inset-0 bg-black/25 print:hidden" aria-hidden="true" />
              <div className="hero-scrim print:hidden" aria-hidden="true" />
            </>
          ) : (
            <div
              className="absolute inset-0 print:hidden"
              style={{
                background: `linear-gradient(135deg, ${coverTheme.primary} 0%, ${coverPairings.bandBackground} 100%)`,
              }}
              aria-hidden="true"
            />
          )}
          <CoverHorizon assetId={theme.coverArtId} />
          <div
            className={`relative z-[2] px-6 py-10 md:px-10 md:py-12 ${
              theme.coverArtId ? "pb-28 md:pb-36 print:pb-10" : ""
            }`}
          >
            <h1 className="text-display font-bold text-white mb-2 print:text-gray-900">
              {itinerary.title}
            </h1>
            {summary && (
              <p className="text-lg text-white/90 font-medium mb-1 print:text-gray-700">{summary}</p>
            )}
            <p className="text-sm text-white print:text-gray-600">
              {itinerary.sections.length} section{itinerary.sections.length !== 1 ? "s" : ""} ·{" "}
              {totalDays} days
            </p>
          </div>
        </div>

        {itinerary.sections.map((section) => (
          <SectionView
            key={section.id}
            section={section}
            dayNumbers={dayNumbers}
            itineraryTheme={itinerary.themePreset}
            itineraryTimezone={itinerary.timezone ?? null}
            packPaletteName={theme.packPaletteName}
            sitePalette={sitePalette}
            dividerArtId={theme.dividerArtId}
          />
        ))}

        <SignOff assetId={theme.coverArtId} accent={coverTheme.accent} />

        {itinerary.updatedAt && (
          <p className="text-xs text-gray-500 mt-6 print:hidden">
            Snapshot · Last updated {formatSnapshotStamp(itinerary.updatedAt)}
          </p>
        )}
      </div>

      {/* Print footer */}
      <div className="hidden print:block px-6 py-4 border-t border-gray-200 text-xs text-gray-600 print:break-inside-avoid">
        This itinerary is a snapshot. View latest online: /portal/{portalSlug}/itinerary/{itinerary.id}
      </div>
    </div>
  );
}

function SectionView({
  section,
  dayNumbers,
  itineraryTheme,
  itineraryTimezone,
  packPaletteName,
  sitePalette,
  dividerArtId,
}: {
  section: Section;
  /** Day id -> global-by-date display number (M1). */
  dayNumbers: Map<number, number>;
  itineraryTheme: string | null;
  itineraryTimezone: string | null;
  packPaletteName: string | null;
  sitePalette: { primary: string; accent: string };
  dividerArtId: string | null;
}) {
  // Effective timezone for this section's day cards (section wins
  // over itinerary; "" = UTC fallback, matching derive.ts).
  const resolvedTz =
    resolveSectionTimezone(section, { timezone: itineraryTimezone }) ?? "";
  const theme = resolveThemePalette(section, itineraryTheme, packPaletteName, sitePalette);
  const pairings = palettePairings({
    name: section.title,
    primary: theme.primary,
    accent: theme.accent,
  });

  return (
    <section
      className="print-section mb-12"
      style={{
        ["--itinerary-primary" as string]: theme.primary,
        ["--itinerary-accent" as string]: theme.accent,
        // Pairing-table shades: safe for small text / thin UI elements.
        ["--itinerary-primary-text" as string]: pairings.smallTextOnWhite,
        ["--itinerary-accent-ui" as string]: pairings.accentUiOnWhite,
      }}
    >
      <div className="mb-6 print:break-after-avoid">
        <h2
          className="text-2xl font-semibold mb-1"
          style={{ color: "var(--itinerary-primary)" }}
        >{section.title}</h2>
        {section.baseCity && (
          <p className="text-sm text-gray-600">Base city: {section.baseCity}</p>
        )}
        {section.startDate && section.endDate && (
          <p className="text-sm text-gray-600">
            {formatDate(section.startDate)} – {formatDate(section.endDate)}
          </p>
        )}
      </div>

      {section.stays.length > 0 && (
        <div className="mb-6 space-y-2">
          {section.stays.map((stay) => {
            const stayBody = (
              <>
              <span className="text-xl">{stayKindIcon(stay.kind)}</span>
              <div className="flex-1">
                <p className="font-medium">{stay.hotelName}</p>
                {staySubline(stay) && (
                  <p className="text-xs text-gray-600">{staySubline(stay)}</p>
                )}
                {stay.address && <p className="text-xs text-gray-600">{stay.address}</p>}
                {stay.kind === "cruise" && (stay.cabin || stay.deck) && (
                  <p className="text-xs text-gray-600">
                    {[stay.cabin && `Cabin ${stay.cabin}`, stay.deck && `Deck ${stay.deck}`]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                )}
                {stay.kind === "cruise" && (stay.embarkPort || stay.disembarkPort) && (
                  <p className="text-xs text-gray-600">
                    {stay.embarkPort && `Embark ${stay.embarkPort}`}
                    {stay.embarkPort && stay.disembarkPort && " → "}
                    {stay.disembarkPort && `Disembark ${stay.disembarkPort}`}
                  </p>
                )}
                {stay.kind === "resort" && stay.mealPlan && (
                  <p className="text-xs text-gray-600">{stay.mealPlan}</p>
                )}
                {stay.kind === "resort" && stay.transfersIncluded && (
                  <p className="text-xs text-gray-600">
                    Airport transfers included{stay.transfersNote ? ` · ${stay.transfersNote}` : ""}
                  </p>
                )}
                <p className="text-xs text-gray-600 mt-1">
                  {formatDate(stay.checkInDate)} → {formatDate(stay.checkOutDate)}
                  {stay.checkInTime &&
                    ` · ${stay.kind === "cruise" ? "Boarding" : "Check-in"} ${stay.checkInTime}`}
                  {stay.checkOutTime &&
                    ` · ${stay.kind === "cruise" ? "Disembark" : "Check-out"} ${stay.checkOutTime}`}
                </p>
              </div>
              </>
            );
            if (stay.photo) {
              return (
                <div
                  key={stay.id}
                  className="bg-white border border-gray-200 rounded-lg overflow-hidden print:border-gray-300 print:break-inside-avoid"
                >
                  <CardPhoto photo={stay.photo} alt={stay.imageAlt ?? ""} variant="stay" />
                  <div className="p-3 flex items-start gap-3">{stayBody}</div>
                </div>
              );
            }
            return (
            <div
              key={stay.id}
              className="bg-white border border-gray-200 rounded-lg p-3 flex items-start gap-3 print:border-gray-300"
            >
              {stayBody}
            </div>
            );
          })}
        </div>
      )}

      <div className="space-y-6">
        {section.days.map((day, i) => (
          <React.Fragment key={day.id}>
            {i > 0 && dividerArtId && <DividerRule assetId={dividerArtId} />}
            <DayView day={day} displayDayNumber={dayNumbers.get(day.id) ?? day.dayNumber} stays={section.stays} dividerArtId={dividerArtId} timezone={resolvedTz} />
          </React.Fragment>
        ))}
      </div>
    </section>
  );
}

function DayView({
  day,
  displayDayNumber,
  stays,
  dividerArtId,
  timezone,
}: {
  day: Day;
  /** Global-by-date display number (M1) — NOT day.dayNumber. */
  displayDayNumber: number;
  stays: Stay[];
  dividerArtId: string | null;
  /** Resolved section timezone ("" = UTC fallback) for the offline
   * client's client-side "today" recompute. */
  timezone: string;
}) {
  const stayTonight = stays.find(
    (s) => s.checkInDate <= day.date && day.date < s.checkOutDate
  );

  const grouped = groupByTimeOfDay(day.segments);

  return (
    <div
      className="day-card print:border-gray-300 print:break-inside-avoid print:shadow-none"
      style={{ borderLeft: "4px solid var(--itinerary-accent-ui, var(--itinerary-accent))" }}
      data-date={day.date}
      data-tz={timezone}
    >
      <div className="bg-gray-50 px-4 py-3 border-b border-gray-200 print:bg-gray-100">
        <div className="flex items-center gap-2">
          <span className="text-lg">{day.title === "At Sea" ? "🌊" : "🌹"}</span>
          <div>
            <p className="font-semibold">
              Day {displayDayNumber} · {formatDate(day.date)}
            </p>
            {day.title && <p className="text-sm text-gray-600">{day.title}</p>}
          </div>
        </div>
        {stayTonight && (
          <p className="text-xs text-gray-600 mt-2">
            {stayKindIcon(stayTonight.kind)} Sleeping at:{" "}
            <span className="font-medium">{staySleepName(stayTonight)}</span>
          </p>
        )}
      </div>

      <div className="p-4">
        {(() => {
          const blocks = day.blocks ?? [];
          const blocksForSlot = (slot: string) => blocks.filter((b) => b.slot === slot);

          const renderSlot = (slot: string) => {
            const bs = blocksForSlot(slot);
            if (bs.length === 0) return null;
            return (
              <div className="space-y-3">
                {bs.map((b) => (
                  <BlockCard key={b.id} block={b} />
                ))}
              </div>
            );
          };

          const renderTimeGroup = (slot: "morning" | "afternoon" | "evening" | "unscheduled") => {
            const segs = grouped[slot];
            if (segs.length === 0) return null;
            return (
              <div>
                <p className="text-xs font-semibold text-gray-600 uppercase tracking-wider mb-2">
                  {slotLabel(slot)}
                </p>
                <div className="space-y-3">
                  {segs.map((seg) => (
                    <SegmentCard key={seg.id} segment={seg} />
                  ))}
                </div>
              </div>
            );
          };

          const hasContent = day.segments.length > 0 || blocks.length > 0;

          if (!hasContent) {
            return day.title === "At Sea" ? (
              <div className="bg-gray-50 border border-gray-200 rounded-lg px-4 py-4 text-center">
                <p className="text-sm text-gray-600">
                  🌊 Day at sea: nothing scheduled. Enjoy the ship.
                </p>
              </div>
            ) : (
              <div className="py-4 text-center">
                {dividerArtId && (
                  <div style={{ color: "var(--itinerary-accent-ui, var(--itinerary-accent))" }}>
                    <EmptyDayGlyph assetId={dividerArtId} />
                  </div>
                )}
                <p className="text-sm text-gray-600 italic">No activities scheduled</p>
              </div>
            );
          }

          return (
            <div className="space-y-6">
              {renderSlot("before-day")}
              {renderTimeGroup("morning")}
              {renderSlot("after-morning")}
              {renderTimeGroup("afternoon")}
              {renderSlot("after-afternoon")}
              {renderTimeGroup("evening")}
              {renderSlot("after-evening")}
              {renderTimeGroup("unscheduled")}
            </div>
          );
        })()}
      </div>
    </div>
  );
}

function SegmentCard({ segment }: { segment: Segment }) {
  const style = SEGMENT_STYLES[segment.type] || SEGMENT_STYLES.activity;

  if (segment.type === "travel") {
    return <TravelCard segment={segment} />;
  }

  const highlightStyle = segment.isHighlighted
    ? {
        borderLeftWidth: "4px",
        borderLeftColor: "var(--itinerary-accent-ui, var(--color-accent))",
      }
    : {};

  const body = (
      <div className="flex items-start gap-3">
        <span className="text-xl">{style.icon}</span>
        <div className="flex-1">
          <div className="flex items-baseline gap-2 flex-wrap">
            <p className="font-medium">{segment.title}</p>
            {segment.startTime && (
              <span className="text-xs text-gray-600">
                {segment.startTime}
                {segment.endTime && ` – ${segment.endTime}`}
              </span>
            )}
          </div>
          {segment.location && (
            <p className="text-sm text-gray-600 mt-0.5">📍 {segment.location}</p>
          )}
          {segment.instructions && (
            <p className="text-sm text-gray-700 mt-2 whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
              {segment.instructions}
            </p>
          )}
          {segment.confirmation && (() => {
            const label = resolveReferenceLabel(segment.referenceType, segment.referenceLabel);
            return (
              <p className="text-xs text-gray-600 mt-2">
                {label ?? "Confirmation"}: <span className="font-mono">{segment.confirmation}</span>
              </p>
            );
          })()}
        </div>
      </div>
  );

  if (segment.photo) {
    return (
      <div
        className={`${style.bg} ${style.border} border rounded-lg overflow-hidden print:break-inside-avoid`}
        style={highlightStyle}
      >
        <CardPhoto photo={segment.photo} alt={segment.imageAlt ?? ""} variant="segment" />
        <div className="p-3">{body}</div>
      </div>
    );
  }

  return (
    <div
      className={`${style.bg} ${style.border} border rounded-lg p-3`}
      style={highlightStyle}
    >
      {body}
    </div>
  );
}

function TravelCard({ segment }: { segment: Segment }) {
  const style = SEGMENT_STYLES.travel;
  const legs = segment.legs ?? [];

  // Backward compat: if no legs exist (legacy data that wasn't migrated yet),
  // fall back to rendering the old segment-column layout.
  if (legs.length === 0) {
    return <LegacyTravelCard segment={segment} />;
  }

  const sorted = [...legs].sort((a, b) => a.legOrder - b.legOrder);
  const gaps = computeConnectionGaps(sorted);

  const highlightStyle = segment.isHighlighted
    ? {
        borderLeftWidth: "4px",
        borderLeftColor: "var(--itinerary-accent-ui, var(--color-accent))",
      }
    : {};

  const body = (
    <>
      <p className="font-medium mb-3">{segment.title}</p>

      <div className="space-y-2">
        {sorted.map((leg, idx) => {
          const crossing = legCrossesDate(leg);
          return (
            <React.Fragment key={leg.id}>
              <LegRow leg={leg} crossing={crossing} />
              {idx < sorted.length - 1 && (() => {
                const gap = gaps.find((g) => g.afterLegOrder === leg.legOrder);
                if (!gap) return null;
                return <ConnectionGapRow minutes={gap.minutes} crossesDate={gap.crossesDate} daysCrossed={gap.daysCrossed} />;
              })()}
            </React.Fragment>
          );
        })}
      </div>

      {segment.instructions && (
        <p className="text-sm text-gray-700 mt-3 whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
          {segment.instructions}
        </p>
      )}
    </>
  );

  if (segment.photo) {
    return (
      <div
        className={`${style.bg} ${style.border} border rounded-lg overflow-hidden print:break-inside-avoid`}
        style={highlightStyle}
      >
        <CardPhoto photo={segment.photo} alt={segment.imageAlt ?? ""} variant="segment" />
        <div className="p-4">{body}</div>
      </div>
    );
  }

  return (
    <div
      className={`${style.bg} ${style.border} border rounded-lg p-4`}
      style={highlightStyle}
    >
      {body}
    </div>
  );
}

const MODE_ICON: Record<string, string> = {
  flight: "✈️",
  train: "🚆",
  bus: "🚌",
  transfer: "🚐",
  other: "📍",
};

function LegRow({
  leg,
  crossing,
}: {
  leg: TravelLeg;
  crossing: { crosses: boolean; days: number };
}) {
  const icon = MODE_ICON[leg.travelMode] || "📍";
  const sameDay = leg.departureAt && leg.arrivalAt
    ? leg.departureAt.slice(0, 10) === leg.arrivalAt.slice(0, 10)
    : true;

  return (
    <div className="bg-white/60 rounded p-2.5 border border-gray-200">
      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-lg">{icon}</span>
        <span className="font-medium text-sm">
          {leg.origin || "?"} → {leg.destination || "?"}
        </span>
        {(leg.operator || leg.identifier) && (
          <span className="text-xs text-gray-600">
            {leg.operator}
            {leg.operator && leg.identifier && " · "}
            {leg.identifier}
          </span>
        )}
      </div>

      {(leg.departureAt || leg.arrivalAt) && (
        <div className="mt-1 text-xs text-gray-600 space-y-0.5">
          {leg.departureAt && (
            <p>
              Departs {formatDateTime(leg.departureAt)}
              {leg.originTimezone && (
                <span className="text-gray-600"> ({leg.originTimezone})</span>
              )}
            </p>
          )}
          {leg.arrivalAt && (
            <p>
              Arrives {formatDateTime(leg.arrivalAt)}
              {leg.destinationTimezone && (
                <span className="text-gray-600"> ({leg.destinationTimezone})</span>
              )}
              {!sameDay && crossing.crosses && (
                <span className="ml-1 text-amber-600 font-medium">
                  +{crossing.days} day{crossing.days !== 1 ? "s" : ""}
                </span>
              )}
            </p>
          )}
        </div>
      )}

      {leg.reference && (
        <p className="text-xs text-gray-600 mt-1 font-mono">{leg.reference}</p>
      )}
    </div>
  );
}

function ConnectionGapRow({
  minutes,
  crossesDate,
  daysCrossed,
}: {
  minutes: number;
  crossesDate: boolean;
  daysCrossed: number;
}) {
  const label = formatGap(minutes);
  return (
    <div className="flex items-center justify-center gap-2 text-xs text-gray-600 py-0.5">
      <span className="h-px bg-gray-300 flex-1 max-w-[40px]" />
      <span>
        {label} connection
        {crossesDate && daysCrossed > 0 && (
          <span className="ml-1 text-amber-600">(+{daysCrossed} day{daysCrossed !== 1 ? "s" : ""})</span>
        )}
      </span>
      <span className="h-px bg-gray-300 flex-1 max-w-[40px]" />
    </div>
  );
}

function formatGap(minutes: number): string {
  if (minutes < 0) return "—";
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

function LegacyTravelCard({ segment }: { segment: Segment }) {
  const style = SEGMENT_STYLES.travel;
  const body = (
      <div className="flex items-start gap-3">
        <span className="text-2xl">✈️</span>
        <div className="flex-1">
          <p className="font-medium mb-3">{segment.title}</p>
          {(segment.departureAirport || segment.arrivalAirport) && (
            <div className="flex items-center gap-3 mb-2">
              <div className="text-center">
                <p className="text-lg font-bold">{segment.departureAirport || "?"}</p>
                {segment.departureDatetime && (
                  <p className="text-xs text-gray-600">{formatDateTime(segment.departureDatetime)}</p>
                )}
              </div>
              <span className="text-gray-600">→</span>
              <div className="text-center">
                <p className="text-lg font-bold">{segment.arrivalAirport || "?"}</p>
                {segment.arrivalDatetime && (
                  <p className="text-xs text-gray-600">{formatDateTime(segment.arrivalDatetime)}</p>
                )}
              </div>
            </div>
          )}
          {(segment.airline || segment.flightNumber) && (
            <p className="text-sm text-gray-700">
              {segment.airline} {segment.flightNumber && `· ${segment.flightNumber}`}
            </p>
          )}
          {segment.instructions && (
            <p className="text-sm text-gray-700 mt-2 whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{segment.instructions}</p>
          )}
        </div>
      </div>
  );

  if (segment.photo) {
    return (
      <div className={`${style.bg} ${style.border} border rounded-lg overflow-hidden print:break-inside-avoid`}>
        <CardPhoto photo={segment.photo} alt={segment.imageAlt ?? ""} variant="segment" />
        <div className="p-4">{body}</div>
      </div>
    );
  }

  return (
    <div className={`${style.bg} ${style.border} border rounded-lg p-4`}>
      {body}
    </div>
  );
}

// ============================================
// HELPERS
// ============================================

function groupByTimeOfDay(segments: Segment[]) {
  const groups: Record<"morning" | "afternoon" | "evening" | "unscheduled", Segment[]> = {
    morning: [],
    afternoon: [],
    evening: [],
    unscheduled: [],
  };

  for (const seg of segments) {
    if (!seg.startTime) {
      groups.unscheduled.push(seg);
      continue;
    }
    const hour = parseInt(seg.startTime.split(":")[0], 10);
    if (hour < 12) groups.morning.push(seg);
    else if (hour < 17) groups.afternoon.push(seg);
    else groups.evening.push(seg);
  }

  return groups;
}

function slotLabel(slot: string): string {
  switch (slot) {
    case "morning": return "☀️ Morning";
    case "afternoon": return "⛅ Afternoon";
    case "evening": return "🌙 Evening";
    case "unscheduled": return "📌 Other";
    default: return slot;
  }
}

function formatDate(dateStr: string): string {
  try {
    return new Date(dateStr + "T00:00:00").toLocaleDateString("en-US", {
      weekday: "long",
      month: "long",
      day: "numeric",
      year: "numeric",
    });
  } catch {
    return dateStr;
  }
}

/** "Snapshot · Last updated" stamp: full date + time, client voice. */
function formatSnapshotStamp(iso: string): string {
  try {
    return new Date(iso).toLocaleString("en-US", {
      month: "long",
      day: "numeric",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

function formatDateTime(dt: string): string {
  try {
    return new Date(dt).toLocaleString("en-US", {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return dt;
  }
}

// ============================================
// BLOCK CARD (Phase 7.6.9)
// ============================================

const IMAGE_SIZE_CLASSES: Record<string, string> = {
  small: "max-w-sm",
  medium: "max-w-2xl",
  full: "max-w-full",
};

function BlockCard({ block }: { block: ItineraryBlock }) {
  const palette = block.paletteOverride ? getPalette(block.paletteOverride) : null;
  const accent = palette?.accent ?? "var(--itinerary-accent, var(--color-accent))";
  const primary = palette?.primary ?? "var(--itinerary-primary, var(--color-primary))";

  if (block.blockType === "image") {
    const sizeClass = IMAGE_SIZE_CLASSES[block.size] || "max-w-2xl";
    return (
      <div className={`${sizeClass} mx-auto print:break-inside-avoid`}>
        {block.imageUrl && (
          <img
            src={block.imageUrl}
            alt={block.imageAlt || ""}
            className="w-full rounded-lg border border-gray-200 print:max-h-[50vh] print:object-contain"
          />
        )}
        {block.imageAlt && (
          <p className="text-xs text-gray-600 mt-1 text-center">{block.imageAlt}</p>
        )}
      </div>
    );
  }

  const variant = block.variant || "info";
  const variantBg = variant === "tip"
    ? `color-mix(in srgb, ${accent} 12%, transparent)`
    : variant === "warning"
    ? "color-mix(in srgb, #f59e0b 15%, transparent)"
    : `color-mix(in srgb, ${primary} 10%, transparent)`;
  const variantBorder = variant === "tip" ? accent : variant === "warning" ? "#f59e0b" : primary;
  const variantIcon = variant === "tip" ? "💡" : variant === "warning" ? "⚠️" : "ℹ️";

  return (
    <div
      className="rounded-lg p-3 border-l-4 print:break-inside-avoid"
      style={{
        backgroundColor: variantBg,
        borderLeftColor: variantBorder,
      }}
    >
      <div className="flex items-start gap-2">
        <span className="text-lg">{variantIcon}</span>
        <p className="text-sm text-gray-800 whitespace-pre-wrap break-words [overflow-wrap:anywhere] flex-1 min-w-0">
          {block.textContent}
        </p>
      </div>
    </div>
  );
}
