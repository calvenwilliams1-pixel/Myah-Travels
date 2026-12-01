/**
 * Sheet field model for the ClientLinq booking sheet (Step A).
 *
 * Pure functions: build the ordered rows the sheet renders, and
 * manage the copied-field keys persisted on the booking so an
 * interrupted invoice can be resumed where Myah left off.
 *
 * Row order follows ClientLinq's screens (per TTAND's workbook):
 * client & passengers → trip dates → each reservation → pricing.
 * Empty values produce no row (no placeholder clutter). Passport /
 * DOB / citizenship are never stored; the Client section carries
 * one non-copyable "look this up" marker instead.
 */

export interface SheetBooking {
  clientName: string | null;
  paxNames: string | null;
  tripStart: string | null;
  tripEnd: string | null;
}

export interface SheetReservation {
  id: number;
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

export interface SheetRow {
  /** Stable key persisted in copied_fields, e.g. "res:3:supplier_name". */
  key: string;
  label: string;
  /** The exact string that lands on the clipboard. */
  value: string;
  /** ClientLinq field is a dropdown: copy the search text, then pick. */
  dropdown?: boolean;
  /** Non-copyable info row (the PII look-up marker). */
  info?: boolean;
}

export interface SheetSection {
  id: string;
  title: string;
  rows: SheetRow[];
}

function text(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function money(value: number | null | undefined): string | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return value.toFixed(2);
}

function row(
  key: string,
  label: string,
  value: string | null,
  extra?: Partial<SheetRow>
): SheetRow | null {
  if (!value) return null;
  return { key, label, value, ...extra };
}

function reservationTitle(r: SheetReservation, index: number): string {
  const bits = [r.productType, r.propertyName ?? r.supplierName].filter(Boolean);
  return bits.length ? `Reservation ${index + 1} — ${bits.join(" · ")}` : `Reservation ${index + 1}`;
}

/**
 * Build the sheet's sections in ClientLinq order. Sections with no
 * rows are dropped, except a reservation keeps its header if it has
 * at least one value. The pricing block appears only when at least
 * one pricing number exists.
 */
export function buildSheetSections(
  booking: SheetBooking,
  reservations: SheetReservation[]
): SheetSection[] {
  const sections: SheetSection[] = [];

  const clientRows = [
    row("client_name", "Client name", text(booking.clientName)),
    row("pax_names", "Passengers", text(booking.paxNames)),
    {
      key: "pii_lookup",
      label: "Passport, date of birth, citizenship",
      value: "Look these up — never stored here",
      info: true,
    } as SheetRow,
  ].filter((r): r is SheetRow => Boolean(r));
  sections.push({ id: "client", title: "Client & passengers", rows: clientRows });

  const tripRows = [
    row("trip_start", "Departure date", text(booking.tripStart)),
    row("trip_end", "Return date", text(booking.tripEnd)),
  ].filter((r): r is SheetRow => Boolean(r));
  if (tripRows.length) sections.push({ id: "trip", title: "Trip dates", rows: tripRows });

  reservations.forEach((r, i) => {
    const rows = [
      row(`res:${r.id}:supplier_name`, "Supplier", text(r.supplierName), { dropdown: true }),
      row(`res:${r.id}:confirmation_number`, "Confirmation number", text(r.confirmationNumber)),
      row(`res:${r.id}:product_type`, "Product type", text(r.productType), { dropdown: true }),
      row(`res:${r.id}:depart_date`, "Departure date", text(r.departDate)),
      row(`res:${r.id}:depart_time`, "Departure time", text(r.departTime)),
      row(`res:${r.id}:depart_city`, "Departure city", text(r.departCity)),
      row(`res:${r.id}:return_date`, "Return date", text(r.returnDate)),
      row(`res:${r.id}:return_time`, "Return time", text(r.returnTime)),
      row(`res:${r.id}:return_city`, "Return city", text(r.returnCity)),
      row(`res:${r.id}:property_name`, "Property / ship", text(r.propertyName)),
      row(`res:${r.id}:room_service_text`, "Room / service", text(r.roomServiceText)),
      row(`res:${r.id}:flight_details`, "Flight / travel details", text(r.flightDetails)),
      row(`res:${r.id}:remarks`, "Remarks", text(r.remarks)),
    ].filter((x): x is SheetRow => Boolean(x));
    if (rows.length) {
      sections.push({ id: `res-${r.id}`, title: reservationTitle(r, i), rows });
    }
  });

  const pricingRows: SheetRow[] = [];
  reservations.forEach((r, i) => {
    const label = reservationTitle(r, i);
    const rows = [
      row(`res:${r.id}:published_fare`, `${label} — published fare`, money(r.publishedFare)),
      row(`res:${r.id}:selling_fare`, `${label} — selling fare`, money(r.sellingFare)),
      row(`res:${r.id}:tax_amount`, `${label} — tax`, money(r.taxAmount)),
      row(`res:${r.id}:commission`, `${label} — commission`, money(r.commission)),
    ].filter((x): x is SheetRow => Boolean(x));
    pricingRows.push(...rows);
  });
  if (pricingRows.length) {
    sections.push({
      id: "pricing",
      title: "Pricing (agent only — never shown to clients)",
      rows: pricingRows,
    });
  }

  return sections;
}

/** All copyable rows in sheet order (info rows excluded). */
export function copyableRows(sections: SheetSection[]): SheetRow[] {
  return sections.flatMap((s) => s.rows.filter((r) => !r.info));
}

// ------------------------------------------------------------
// Copied-state helpers. copied_fields is a JSON array of keys.
// ------------------------------------------------------------

export function parseCopied(json: string | null | undefined): string[] {
  if (!json) return [];
  try {
    const parsed = JSON.parse(json);
    return Array.isArray(parsed) ? parsed.filter((k) => typeof k === "string") : [];
  } catch {
    return [];
  }
}

export function serializeCopied(keys: string[]): string {
  return JSON.stringify([...new Set(keys)]);
}

export function toggleCopiedKey(keys: string[], key: string, copied: boolean): string[] {
  const set = new Set(keys);
  if (copied) set.add(key);
  else set.delete(key);
  return [...set];
}

/**
 * The next row to highlight: first uncopied row after `afterKey`
 * (wrapping to the first uncopied row overall), or null when all
 * copyable rows are done.
 */
export function nextUncopiedKey(
  rows: SheetRow[],
  copied: Set<string>,
  afterKey?: string | null
): string | null {
  const uncopied = rows.filter((r) => !copied.has(r.key));
  if (!uncopied.length) return null;
  if (afterKey) {
    const idx = rows.findIndex((r) => r.key === afterKey);
    const later = uncopied.find((r) => rows.indexOf(r) > idx);
    if (later) return later.key;
  }
  return uncopied[0].key;
}
