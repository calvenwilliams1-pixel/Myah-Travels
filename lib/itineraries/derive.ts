import type { getFullItinerary } from "./index";

type FullItinerary = NonNullable<Awaited<ReturnType<typeof getFullItinerary>>>;

/**
 * THE day-numbering rule for every client view (bug-hunt math M1):
 * GLOBAL, BY DATE. Day 1 is the trip's earliest dated day; numbers
 * run 1..N over all days sorted by date across sections. The stored
 * per-section dayNumber restarts at 1 in each section — it is an
 * editing artifact (editors and the sailing layout use it) and must
 * never surface in a client view, or the same day is "Day 1" in the
 * full itinerary and "Day 5" in glance/day-by-day.
 *
 * Days are collected in section order and stable-sorted by date —
 * exactly what deriveDayByDay does — so every view agrees even on
 * duplicate dates (which create/update validation should prevent).
 */
function tripDaysByDate(
  sections: Array<{ days?: Array<any> }> | undefined
): Array<{ section: any; day: any }> {
  const entries: Array<{ section: any; day: any }> = [];
  for (const section of sections ?? []) {
    for (const day of section.days ?? []) {
      entries.push({ section, day });
    }
  }
  entries.sort((a, b) =>
    (a.day.date ?? "").localeCompare(b.day.date ?? "")
  );
  return entries;
}

/** Day id -> global-by-date display number (see rule above). */
export function globalDayNumbers(fullItinerary: {
  sections?: Array<{ days?: Array<{ id: number; date?: string | null }> }>;
}): Map<number, number> {
  const map = new Map<number, number>();
  tripDaysByDate(fullItinerary.sections).forEach(({ day }, i) => {
    map.set(day.id, i + 1);
  });
  return map;
}

export interface GlanceTransport {
  mode: "flight" | "train" | "bus" | "transfer" | "other";
  operator: string | null;
  identifier: string | null;
  legCount: number;
}

export interface GlanceDay {
  dayNumber: number;
  date: string;
  /**
   * Resolved timezone of this day's section (section -> itinerary ->
   * "" = UTC fallback, same convention as DayIndexEntry.tz). Ships
   * with the day so the client can recompute "today" per section at
   * view time — offline snapshots condense against the traveller's
   * clock, not the server's render instant (seams R5).
   */
  tz: string;
  sectionTitle: string;
  stayName: string | null;
  stayKind: string | null;
  stayLine: string | null;
  transport: GlanceTransport[];
  anchorActivity: string | null;
}

export interface GlanceData {
  itineraryTitle: string;
  days: GlanceDay[];
}

/**
 * Map a raw travelMode string to the whitelisted transport union.
 * Unknown values map to "other" rather than throwing.
 */
function mapTravelMode(raw: string | undefined): GlanceTransport["mode"] {
  switch (raw) {
    case "flight":
      return "flight";
    case "train":
      return "train";
    case "bus":
      return "bus";
    case "transfer":
      return "transfer";
    default:
      return "other";
  }
}

/**
 * Derive a client-facing Glance summary from a full itinerary.
 *
 * Pure function: no DB access, no side effects. Takes the output of
 * getFullItinerary and projects only the whitelisted fields. Everything
 * else — times, addresses, references, instructions, phone numbers —
 * is deliberately dropped. This is the spec's core promise.
 */
export function deriveGlance(
  fullItinerary: FullItinerary,
  options?: { todayISO?: string; now?: Date }
): GlanceData {
  const days: GlanceDay[] = [];
  const todayISO = options?.todayISO;
  const now = options?.now;

  // Chronological across the whole trip, numbered by the shared
  // global-by-date rule (M1) — NOT by section position. Numbering
  // and listing use the same date order, so numbers always ascend
  // down the page even after sections are reordered in the editor;
  // each day still carries its own section's title and stays.
  const entries = tripDaysByDate(fullItinerary.sections);

  for (let i = 0; i < entries.length; i++) {
    const { section, day } = entries[i];

    // Day numbers stay the trip's own — a remaining day keeps its
    // real number after condensing (below).
    const dayNumber = i + 1;
    // Stay: checkIn <= day.date < checkOut. Latest checkIn wins on tie.
    const matchingStays = section.stays
      .filter(
        (s: any) =>
          s.checkInDate &&
          s.checkOutDate &&
          s.checkInDate <= day.date &&
          s.checkOutDate > day.date
      )
      .sort((a: any, b: any) => (b.checkInDate ?? "").localeCompare(a.checkInDate ?? ""));
    const stayName = matchingStays[0]?.hotelName ?? null;
    const stayKind = (matchingStays[0] as any)?.kind ?? null;
    const stayLine = (matchingStays[0] as any)?.cruiseLine ?? null;

    // Transport: one entry per travel segment, sorted by startTime (null last),
    // tiebreaker by segment id for deterministic output.
    const travelSegments = day.segments
      .filter((s: any) => s.type === "travel")
      .sort((a: any, b: any) => {
        if (a.startTime && b.startTime) return a.startTime.localeCompare(b.startTime);
        if (a.startTime) return -1;
        if (b.startTime) return 1;
        return (a.id ?? 0) - (b.id ?? 0);
      });

    const transport: GlanceTransport[] = travelSegments.map((seg: any) => {
      const legs: any[] = seg.legs ?? [];
      const firstLeg = legs[0]; // may be undefined for zero-leg travel
      return {
        mode: mapTravelMode(firstLeg?.travelMode),
        operator: firstLeg?.operator ?? seg.airline ?? null,
        identifier: firstLeg?.identifier ?? seg.flightNumber ?? null,
        legCount: legs.length,
      };
    });

    // Anchor activity: first segment with type === "activity".
    const anchorSeg = day.segments.find((s: any) => s.type === "activity");
    const anchorActivity = anchorSeg?.title ?? null;

    days.push({
      dayNumber,
      date: day.date,
      tz: resolveSectionTimezone(section, fullItinerary) ?? "",
      sectionTitle: section.title,
      stayName,
      stayKind,
      stayLine,
      transport,
      anchorActivity,
    });
  }

  // The glance condenses as the trip unfolds: once a day is finished
  // it drops out, so the summary always shows what's still ahead
  // (today included). With `now`, each day is judged against today
  // IN ITS OWN SECTION'S timezone — the same per-section clock
  // deriveDayByDay and the itinerary page use, so the glance never
  // disagrees with the tiles beside it (seams R5). `todayISO` is the
  // legacy single-date form, kept for existing callers/tests; `now`
  // takes precedence when both are given.
  if (now) {
    return { itineraryTitle: fullItinerary.title, days: condenseGlanceDays(days, now) };
  }
  if (todayISO) {
    return {
      itineraryTitle: fullItinerary.title,
      days: days.filter((d) => !(d.date && d.date < todayISO)),
    };
  }
  return { itineraryTitle: fullItinerary.title, days };
}

/**
 * Drop finished days from a glance day list as of `now`, judging each
 * day against today in its own section's timezone. Pure; shared by
 * deriveGlance (server derivation) and ItineraryGlanceView (client
 * recompute at view time, so a cached offline wall condenses against
 * the traveller's clock instead of the server's render instant).
 * Undated days are kept, matching deriveGlance's historical rule.
 */
export function condenseGlanceDays(days: GlanceDay[], now: Date): GlanceDay[] {
  return days.filter(
    (d) => !d.date || d.date >= formatDateISOInTimezone(now, d.tz || null)
  );
}

// ============================================
// D-b: Day by Day derivation
// ============================================

export type DayByDayState =
  | { state: "pre-trip"; daysUntil: number; destination: string }
  | { state: "during-trip"; day: DayByDayData }
  | { state: "post-trip" }
  | { state: "no-plan-today" }
  | { state: "no-window" };

export interface DayByDayTransport {
  mode: "flight" | "train" | "bus" | "transfer" | "other";
  operator: string | null;
  identifier: string | null;
  origin: string | null;
  destination: string | null;
  departureAt: string | null;
  arrivalAt: string | null;
  legCount: number;
}

export interface DayByDaySegment {
  title: string;
  type: "activity" | "travel" | "meal" | "free_day";
  startTime: string | null;
  endTime: string | null;
  location: string | null;
  transport?: DayByDayTransport;
}

export interface DayByDayStay {
  hotelName: string;
  kind: string;
  cruiseLine: string | null;
  resortBrand: string | null;
  mealPlan: string | null;
  checkInTime: string | null;
  checkOutTime: string | null;
  isCheckinDay: boolean;
  isCheckoutDay: boolean;
  /**
   * Turnover day only: a DIFFERENT stay in the same section checks out
   * today while this stay covers tonight. Carries the departing stay's
   * name + checkout time so the morning checkout isn't lost when
   * tonight's stay is the card's subject. Null on all other days
   * (when the departing stay IS the subject, isCheckoutDay covers it).
   */
  departingCheckout?: {
    hotelName: string;
    kind: string;
    checkOutTime: string | null;
  } | null;
}

export interface DayByDayData {
  dayNumber: number;
  date: string;
  title: string | null;
  sectionTitle: string;
  segments: DayByDaySegment[];
  stay: DayByDayStay | null;
}

/**
 * Format a Date as "YYYY-MM-DD" in the given IANA timezone.
 * Deterministic — uses formatToParts, no locale dependence.
 * Falls back to UTC if timezone is null or invalid.
 */
export function formatDateISOInTimezone(date: Date, timezone: string | null): string {
  const tz = timezone || "UTC";
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(date);
    const get = (type: string) => parts.find(p => p.type === type)?.value ?? "00";
    return `${get("year")}-${get("month")}-${get("day")}`;
  } catch {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: "UTC",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(date);
    const get = (type: string) => parts.find(p => p.type === type)?.value ?? "00";
    return `${get("year")}-${get("month")}-${get("day")}`;
  }
}

/**
 * Compute today's date as "YYYY-MM-DD" in the given timezone.
 * Takes `now` for testability.
 */
export function computeTodayInTimezone(
  timezone: string | null,
  now: Date = new Date()
): string {
  return formatDateISOInTimezone(now, timezone);
}

/**
 * Diff in days between two YYYY-MM-DD strings, parsed as UTC to avoid DST shifts.
 */
function daysBetweenUTC(fromISO: string, toISO: string): number {
  const from = Date.parse(fromISO + "T00:00:00Z");
  const to = Date.parse(toISO + "T00:00:00Z");
  return Math.round((to - from) / 86400000);
}

/**
 * Derive today's plan from a full itinerary.
 *
 * States:
 * - pre-trip: today is before the first day. Returns countdown + destination.
 * - during-trip: today matches a day. Returns that day's medium-detail data.
 * - post-trip: today is after the last day.
 * - no-plan-today: today is within the window but no day row exists for today.
 * - no-window: itinerary has no days at all.
 */
/**
 * Resolve the effective timezone for a section.
 *
 * Inheritance: section.timezone ?? itinerary.timezone ?? null (UTC fallback).
 * Centralised so future consumers (glance cards, arrival reminders, flight-day
 * logic) share the same rule.
 */
export function resolveSectionTimezone(
  section: any,
  itinerary: any
): string | null {
  return section?.timezone ?? itinerary?.timezone ?? null;
}

/**
 * Build one day's medium-detail banner data AS IF that day were
 * today: segments in start-time order, and the stay resolved
 * against the day's own date (tonight's stay, departing stay on
 * checkout day, turnover departingCheckout — see deriveDayByDay).
 * Shared by deriveDayByDay (server "today") and deriveDayIndex
 * (per-day detail shipped to the client), so the offline
 * recomputed banner renders exactly what the server banner would
 * have rendered that morning (bug-hunt pwa R9).
 */
export function buildDayByDayData(
  section: any,
  day: any,
  globalDayNumber: number
): DayByDayData {
  const today = day.date;

  // Segments (medium detail: no instructions, no references)
  const segments: DayByDaySegment[] = (day.segments ?? [])
    .slice()
    .sort((a: any, b: any) => {
      if (a.startTime && b.startTime) return a.startTime.localeCompare(b.startTime);
      if (a.startTime) return -1;
      if (b.startTime) return 1;
      return (a.id ?? 0) - (b.id ?? 0);
    })
    .map((seg: any) => {
      const base: DayByDaySegment = {
        title: seg.title,
        type: seg.type,
        startTime: seg.startTime ?? null,
        endTime: seg.endTime ?? null,
        location: seg.location ?? null,
      };
      if (seg.type === "travel") {
        const legs: any[] = seg.legs ?? [];
        const firstLeg = legs[0];
        base.transport = {
          mode: mapTravelMode(firstLeg?.travelMode),
          operator: firstLeg?.operator ?? seg.airline ?? null,
          identifier: firstLeg?.identifier ?? seg.flightNumber ?? null,
          origin: firstLeg?.origin ?? null,
          destination: firstLeg?.destination ?? null,
          departureAt: firstLeg?.departureAt ?? null,
          arrivalAt: firstLeg?.arrivalAt ?? null,
          legCount: legs.length,
        };
      }
      return base;
    });

  // Stay for today. Two candidates, same section scope as before:
  // - tonight's stay: checkIn <= today < checkOut ("sleeping at" —
  //   the rule glance and the full view's stayTonight use; unchanged).
  // - departing stay: checkOut === today. The traveller is still
  //   there this morning and needs the checkout time, so checkout
  //   day must show a stay too (previously the checkOut > today
  //   filter made isCheckoutDay unreachable and the card showed no
  //   stay at all on checkout morning).
  // Latest checkIn wins ties within each candidate set.
  const byLatestCheckIn = (a: any, b: any) =>
    (b.checkInDate ?? "").localeCompare(a.checkInDate ?? "");
  const startedStays = (section.stays ?? []).filter(
    (s: any) => s.checkInDate && s.checkOutDate && s.checkInDate <= today
  );
  const tonightStay = startedStays
    .filter((s: any) => s.checkOutDate > today)
    .sort(byLatestCheckIn)[0];
  const departingStay = startedStays
    .filter((s: any) => s.checkOutDate === today)
    .sort(byLatestCheckIn)[0];

  // Tonight's stay is the card's subject when there is one; on a
  // turnover day the departing stay rides along as
  // departingCheckout so its checkout time still shows. With no
  // tonight stay, the departing stay itself is the subject and
  // isCheckoutDay drives the checkout-time line.
  const stayRow = tonightStay ?? departingStay;
  const stay: DayByDayStay | null = stayRow
    ? {
        hotelName: stayRow.hotelName,
        kind: stayRow.kind ?? "hotel",
        cruiseLine: stayRow.cruiseLine ?? null,
        resortBrand: stayRow.resortBrand ?? null,
        mealPlan: stayRow.mealPlan ?? null,
        checkInTime: stayRow.checkInTime ?? null,
        checkOutTime: stayRow.checkOutTime ?? null,
        isCheckinDay: stayRow.checkInDate === today,
        isCheckoutDay: stayRow.checkOutDate === today,
        departingCheckout:
          tonightStay && departingStay
            ? {
                hotelName: departingStay.hotelName,
                kind: departingStay.kind ?? "hotel",
                checkOutTime: departingStay.checkOutTime ?? null,
              }
            : null,
      }
    : null;
  return {
    dayNumber: globalDayNumber,
    date: day.date,
    title: day.title ?? null,
    sectionTitle: section.title,
    segments,
    stay,
  };
}

/** One row of the day index the wall banner uses to recompute
 * "today" client-side (offline snapshots stay correct). Carries
 * the day's full banner detail (`day`) so a recomputed banner
 * shows the same stay/segments as the server render — the index
 * used to be title-only, and the offline banner lost its detail
 * (bug-hunt pwa R9). `day` is DayByDayData: the same whitelisted
 * medium detail the banner already shows members (no
 * instructions, references, or addresses). */
export interface DayIndexEntry {
  date: string;
  tz: string;
  dayNumber: number;
  title: string | null;
  sectionTitle: string;
  day: DayByDayData;
}

/**
 * Build the client day index for an itinerary: every dated day,
 * date-sorted across sections with global-by-date numbers (the
 * M1 rule), each carrying its section timezone and its full
 * banner detail. The wall ships this with the server-derived
 * banner; DayByDayView recomputes "today" from it at view time.
 */
export function deriveDayIndex(fullItinerary: FullItinerary): DayIndexEntry[] {
  return (fullItinerary.sections ?? [])
    .flatMap((section: any) =>
      (section.days ?? []).map((day: any) => ({ section, day }))
    )
    .filter(({ day }: any) => !!day.date)
    .sort((a: any, b: any) => String(a.day.date).localeCompare(String(b.day.date)))
    .map(({ section, day }: any, i: number) => ({
      date: day.date,
      tz: resolveSectionTimezone(section, fullItinerary) ?? "",
      dayNumber: i + 1,
      title: day.title ?? null,
      sectionTitle: section.title ?? section.baseCity ?? "",
      day: buildDayByDayData(section, day, i + 1),
    }));
}

/**
 * Derive today's plan from a full itinerary.
 *
 * Timezone resolution:
 * 1. For each section, compute today in that section's resolved timezone
 *    (section.timezone ?? itinerary.timezone ?? UTC).
 * 2. Find the section containing a day matching "today in that section's
 *    timezone". That's the active section.
 * 3. If no section matches, use the itinerary default timezone for
 *    pre-trip / post-trip / gap determination.
 *
 * Assumes itinerary_day.date values are unique across the entire itinerary
 * (enforced at create/update time). If two sections match, log an error
 * and return the first deterministic match — should never happen in practice.
 *
 * States:
 * - pre-trip: today (in itinerary default tz) is before the first day
 * - during-trip: today matches a day in some section's tz
 * - post-trip: today (in itinerary default tz) is after the last day
 * - no-plan-today: today is within the trip window but no day exists
 * - no-window: itinerary has no days
 */
export function deriveDayByDay(
  fullItinerary: FullItinerary,
  now: Date = new Date(),
  destination: string = ""
): DayByDayState {
  const sections = fullItinerary.sections ?? [];
  const itineraryTz = (fullItinerary as any).timezone ?? null;

  // Collect all days across sections, sort by date, then assign global numbers.
  const allDays: Array<{ section: any; day: any }> = [];
  for (const section of sections) {
    for (const day of section.days ?? []) {
      allDays.push({ section, day });
    }
  }

  if (allDays.length === 0) {
    return { state: "no-window" };
  }

  // Explicit sort — do not assume section.day order produces chronological order.
  allDays.sort((a, b) =>
    (a.day.date ?? "").localeCompare(b.day.date ?? "")
  );

  const sortedDates = allDays
    .map((d) => d.day.date)
    .filter((d): d is string => typeof d === "string" && d.length > 0);

  if (sortedDates.length === 0) {
    return { state: "no-window" };
  }

  const earliest = sortedDates[0];
  const latest = sortedDates[sortedDates.length - 1];

  // Compute today per section's timezone
  const sectionTodayMap = new Map<number, string>();
  for (const section of sections) {
    const tz = resolveSectionTimezone(section, fullItinerary);
    sectionTodayMap.set(section.id, formatDateISOInTimezone(now, tz));
  }

  // Find matching days across sections
  const matches: Array<{ section: any; day: any; globalDayNumber: number }> = [];
  let counter = 1;
  for (const entry of allDays) {
    const sectionToday = sectionTodayMap.get(entry.section.id);
    if (sectionToday && entry.day.date === sectionToday) {
      matches.push({ section: entry.section, day: entry.day, globalDayNumber: counter });
    }
    counter++;
  }

  if (matches.length > 1) {
    console.error(
      `[deriveDayByDay] AMBIGUOUS: ${matches.length} sections match today's date. ` +
        `Itinerary dates should be unique. Matches: ` +
        matches
          .map((m) => `${m.section.title}=${m.day.date}`)
          .join(", ")
    );
  }

  if (matches.length >= 1) {
    const { section, day, globalDayNumber } = matches[0];
    return {
      state: "during-trip",
      day: buildDayByDayData(section, day, globalDayNumber),
    };
  }

  // No section matched today — use itinerary default timezone for window state
  const fallbackToday = formatDateISOInTimezone(now, itineraryTz);

  if (fallbackToday < earliest) {
    return {
      state: "pre-trip",
      daysUntil: daysBetweenUTC(fallbackToday, earliest),
      destination,
    };
  }
  if (fallbackToday > latest) {
    return { state: "post-trip" };
  }

  return { state: "no-plan-today" };
}
