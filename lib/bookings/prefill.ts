/**
 * Prefill mapping for booking sheets (Step A): turns a full
 * itinerary (lib/itineraries getFullItinerary shape) + portal +
 * members into booking + reservation drafts Myah can correct.
 *
 * Pure functions only — no DB access — so the mapping is unit
 * tested without fixtures. Nothing is invented: a field the
 * itinerary doesn't hold stays empty for Myah to fill from the
 * supplier confirmation.
 */

export interface BookingDraft {
  bookedBy: string;
  clientName: string | null;
  paxNames: string | null;
  tripStart: string | null;
  tripEnd: string | null;
  itineraryId: number | null;
  reservations: ReservationDraft[];
}

export interface ReservationDraft {
  supplierName: string | null;
  confirmationNumber: string | null;
  productType: string | null;
  departDate: string | null;
  departTime: string | null;
  departCity: string | null;
  returnDate: string | null;
  returnTime: string | null;
  returnCity: string | null;
  propertyName: string | null;
  roomServiceText: string | null;
  flightDetails: string | null;
  remarks: string | null;
  publishedFare: number | null;
  sellingFare: number | null;
  taxAmount: number | null;
  commission: number | null;
}

export interface PrefillMember {
  name?: string | null;
  canonicalName?: string | null;
}

export interface PrefillPortal {
  name?: string | null;
  departureDate?: string | null;
  returnDate?: string | null;
}

type AnyRow = Record<string, any>;

export function clean(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

/** "2027-03-20T13:05:00" / "2027-03-20 13:05" / "2027-03-20" → parts. */
export function splitDateTime(value: unknown): { date: string | null; time: string | null } {
  const text = clean(value);
  if (!text) return { date: null, time: null };
  const match = text.match(/^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}))?/);
  if (!match) return { date: text, time: null };
  return { date: match[1], time: match[2] ?? null };
}

function stayProductType(kind: unknown): string {
  if (kind === "cruise") return "Cruise";
  if (kind === "resort") return "Resort";
  return "Hotel";
}

function travelProductType(mode: unknown): string {
  switch (mode) {
    case "flight":
      return "Flight";
    case "train":
      return "Train";
    case "bus":
      return "Bus";
    case "transfer":
      return "Transfer";
    default:
      return "Travel";
  }
}

function stayRoomServiceText(stay: AnyRow): string | null {
  const parts: string[] = [];
  if (clean(stay.cabin)) parts.push(`Cabin ${clean(stay.cabin)}`);
  if (clean(stay.deck)) parts.push(`Deck ${clean(stay.deck)}`);
  if (clean(stay.mealPlan)) parts.push(clean(stay.mealPlan)!);
  if (stay.transfersIncluded) parts.push("Transfers included");
  if (clean(stay.transfersNote)) parts.push(clean(stay.transfersNote)!);
  return parts.length ? parts.join(", ") : null;
}

function stayToReservation(stay: AnyRow, section: AnyRow): ReservationDraft {
  const kind = stay.kind ?? "hotel";
  const supplier =
    kind === "cruise"
      ? clean(stay.cruiseLine) ?? clean(stay.hotelName)
      : kind === "resort"
        ? clean(stay.resortBrand) ?? clean(stay.hotelName)
        : clean(stay.hotelName);
  return {
    supplierName: supplier,
    confirmationNumber: null,
    productType: stayProductType(kind),
    departDate: clean(stay.checkInDate),
    departTime: clean(stay.checkInTime),
    departCity: clean(stay.embarkPort) ?? clean(section.baseCity),
    returnDate: clean(stay.checkOutDate),
    returnTime: clean(stay.checkOutTime),
    returnCity: clean(stay.disembarkPort) ?? clean(section.baseCity),
    propertyName: clean(stay.hotelName),
    roomServiceText: stayRoomServiceText(stay),
    flightDetails: null,
    remarks: clean(stay.notes),
    publishedFare: null,
    sellingFare: null,
    taxAmount: null,
    commission: null,
  };
}

function legLine(leg: AnyRow): string {
  const head = [clean(leg.operator), clean(leg.identifier)].filter(Boolean).join(" ");
  const route = [clean(leg.origin), clean(leg.destination)].filter(Boolean).join(" → ");
  const dep = splitDateTime(leg.departureAt);
  const arr = splitDateTime(leg.arrivalAt);
  const times = [
    dep.date ? `dep ${dep.date}${dep.time ? ` ${dep.time}` : ""}` : null,
    arr.date ? `arr ${arr.date}${arr.time ? ` ${arr.time}` : ""}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
  return [head, route, times].filter(Boolean).join(" · ");
}

function travelToReservation(segment: AnyRow, day: AnyRow): ReservationDraft {
  const legs: AnyRow[] = Array.isArray(segment.legs) ? segment.legs : [];
  const firstLeg = legs[0];
  const lastLeg = legs[legs.length - 1];

  const dep = firstLeg
    ? splitDateTime(firstLeg.departureAt)
    : splitDateTime(segment.departureDatetime);
  const arr = lastLeg
    ? splitDateTime(lastLeg.arrivalAt)
    : splitDateTime(segment.arrivalDatetime);

  const flightDetails =
    legs.length > 0
      ? legs.map(legLine).filter(Boolean).join("; ") || null
      : clean(segment.flightNumber) || clean(segment.airline)
        ? [clean(segment.airline), clean(segment.flightNumber)].filter(Boolean).join(" ")
        : null;

  return {
    supplierName: clean(segment.airline) ?? clean(firstLeg?.operator),
    confirmationNumber: clean(segment.confirmation) ?? clean(firstLeg?.reference),
    productType: travelProductType(firstLeg?.travelMode ?? (segment.airline ? "flight" : null)),
    departDate: dep.date ?? clean(day.date),
    departTime: dep.time ?? clean(segment.startTime),
    departCity: clean(firstLeg?.origin) ?? clean(segment.departureAirport),
    returnDate: arr.date,
    returnTime: arr.time ?? clean(segment.endTime),
    returnCity: clean(lastLeg?.destination) ?? clean(segment.arrivalAirport),
    propertyName: null,
    roomServiceText: null,
    flightDetails,
    remarks: clean(segment.instructions),
    publishedFare: null,
    sellingFare: null,
    taxAmount: null,
    commission: null,
  };
}

function sortKey(r: ReservationDraft): string {
  return `${r.departDate ?? "9999-99-99"}T${r.departTime ?? "99:99"}`;
}

/**
 * Build a booking draft from a full itinerary. Reservations come
 * from stays (hotels / resorts / cruises) and travel segments
 * (flights / trains / transfers), sorted by departure. Activities
 * and meals are not ClientLinq reservations and are skipped.
 */
export function buildBookingFromItinerary(
  itinerary: AnyRow,
  portal: PrefillPortal | null,
  members: PrefillMember[]
): BookingDraft {
  const sections: AnyRow[] = Array.isArray(itinerary.sections) ? itinerary.sections : [];

  const pax = members
    .map((m) => clean(m.name) ?? clean(m.canonicalName))
    .filter((n): n is string => Boolean(n));

  const sectionStarts = sections.map((s) => clean(s.startDate)).filter(Boolean) as string[];
  const sectionEnds = sections.map((s) => clean(s.endDate)).filter(Boolean) as string[];
  const dayDates = sections.flatMap((s) =>
    (Array.isArray(s.days) ? s.days : []).map((d: AnyRow) => clean(d.date)).filter(Boolean)
  ) as string[];

  // The itinerary's own dates win (earliest section start / latest
  // section end, with dated days counting toward the span); portal
  // departure/return dates are only a fallback for an undated
  // itinerary, per side (pass1-booking R8).
  const itineraryStart = [...sectionStarts, ...dayDates].sort()[0] ?? null;
  const itineraryEnd = [...sectionEnds, ...dayDates].sort().slice(-1)[0] ?? null;
  const tripStart = itineraryStart ?? clean(portal?.departureDate);
  const tripEnd = itineraryEnd ?? clean(portal?.returnDate);

  const reservations: ReservationDraft[] = [];
  for (const section of sections) {
    for (const stay of Array.isArray(section.stays) ? section.stays : []) {
      reservations.push(stayToReservation(stay, section));
    }
    for (const day of Array.isArray(section.days) ? section.days : []) {
      for (const segment of Array.isArray(day.segments) ? day.segments : []) {
        if (segment.type === "travel") {
          reservations.push(travelToReservation(segment, day));
        }
      }
    }
  }
  reservations.sort((a, b) => sortKey(a).localeCompare(sortKey(b)));

  return {
    bookedBy: "Myah",
    clientName: pax[0] ?? clean(portal?.name) ?? clean(itinerary.title),
    paxNames: pax.length ? pax.join(", ") : null,
    tripStart,
    tripEnd,
    itineraryId: typeof itinerary.id === "number" ? itinerary.id : null,
    reservations,
  };
}

export function emptyReservation(): ReservationDraft {
  return {
    supplierName: null,
    confirmationNumber: null,
    productType: null,
    departDate: null,
    departTime: null,
    departCity: null,
    returnDate: null,
    returnTime: null,
    returnCity: null,
    propertyName: null,
    roomServiceText: null,
    flightDetails: null,
    remarks: null,
    publishedFare: null,
    sellingFare: null,
    taxAmount: null,
    commission: null,
  };
}
