import { getFullItinerary } from "./index";
import {
  deriveGlance,
  deriveDayByDay,
  resolveSectionTimezone,
} from "./derive";
import { todayISOInTimezone } from "./dates";
import type { GlanceData, DayByDayState } from "./derive";

/** One row of the compact day index the wall banner uses to
 * recompute "today" client-side (offline snapshots stay correct). */
export interface DayIndexEntry {
  date: string;
  tz: string;
  dayNumber: number;
  title: string | null;
  sectionTitle: string;
}

interface PortalItemLike {
  id: number;
  sourceType: string;
  itineraryId?: number | null;
}

/**
 * Attach derived data to portal wall items.
 *
 * - `itinerary_glance` → deriveGlance, attaches `glance`
 * - `itinerary_today` → deriveDayByDay, attaches `dayByDay`
 * - Everything else (including `itinerary` full) passes through unchanged
 *
 * Per-item failure isolation: `derivedError: true` on failure.
 * Never throws, never blocks other items.
 */
export async function attachDerivedItems<T extends PortalItemLike>(
  items: T[]
): Promise<(T & {
  glance?: GlanceData;
  dayByDay?: DayByDayState;
  dayIndex?: DayIndexEntry[];
  itineraryTz?: string | null;
  itineraryFontPairing?: string | null;
  derivedError?: boolean;
})[]> {
  return Promise.all(
    items.map(async (item) => {
      const isGlance = item.sourceType === "itinerary_glance";
      const isToday = item.sourceType === "itinerary_today";

      if (!isGlance && !isToday) return item;

      if (!item.itineraryId) {
        console.error(
          `[attach-derived-items] portal_item ${item.id} is ${item.sourceType} but has no itineraryId`
        );
        return { ...item, derivedError: true as const };
      }

      try {
        const full = await getFullItinerary(item.itineraryId);
        if (!full) {
          console.error(
            `[attach-derived-items] portal_item ${item.id} references itinerary ${item.itineraryId} which is missing or deleted`
          );
          return { ...item, derivedError: true as const };
        }

        if (isGlance) {
          // Condense against "today" in the itinerary's own timezone,
          // so finished days drop out of the summary as the trip goes.
          const glance = deriveGlance(full, {
            todayISO: todayISOInTimezone((full as any).timezone ?? null),
          });
          return { ...item, glance, itineraryFontPairing: full.fontPairing ?? null };
        }

        // itinerary_today
        const destination =
          (full.sections?.[0] as any)?.baseCity ||
          full.title ||
          "your trip";
        const dayByDay = deriveDayByDay(full, new Date(), destination);
        // Compact day index for client-side today recompute. Day
        // numbers mirror deriveDayByDay: 1-based over all days
        // sorted by date across sections.
        const dayIndex: DayIndexEntry[] = (full.sections ?? [])
          .flatMap((section: any) =>
            (section.days ?? []).map((day: any) => ({ section, day }))
          )
          .filter(({ day }: any) => !!day.date)
          .sort((a: any, b: any) => String(a.day.date).localeCompare(String(b.day.date)))
          .map(({ section, day }: any, i: number) => ({
            date: day.date,
            tz: resolveSectionTimezone(section, full) ?? "",
            dayNumber: i + 1,
            title: day.title ?? null,
            sectionTitle: section.title ?? section.baseCity ?? "",
          }));
        return {
          ...item,
          dayByDay,
          dayIndex,
          itineraryTz: (full as any).timezone ?? null,
          itineraryFontPairing: full.fontPairing ?? null,
        };
      } catch (err) {
        console.error(
          `[attach-derived-items] derive failed for portal_item ${item.id} (itinerary ${item.itineraryId}):`,
          err
        );
        return { ...item, derivedError: true as const };
      }
    })
  );
}
