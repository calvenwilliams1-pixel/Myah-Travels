import { upsertFieldValue, decrementFieldValue } from "./field-values";
import { upsertEntity, decrementEntity } from "./entities";
import { FIELD_KEYS, ENTITY_KINDS } from "./field-keys";
import { normalizeFreeform, normalizeHotelName } from "./normalize";
import { getCruiseLines, getResortBrands } from "./statics";

// ============================================================
// RECORDING (Phase 7.8)
// Fire-and-forget helpers called from API routes after a successful
// save. Every failure is caught and logged so a suggestion-system
// problem never breaks a real write.
// NOTE (Risky fix #66, 2026-12-03): the old per-entity recorders
// (recordStayFields/recordSegmentFields/recordSectionFields/
// recordDayFields) were deleted — they had zero callers and the stay
// one wrote stay.notes into suggestion memory (privacy footgun).
// Stay/segment/section recording goes through the allowlist
// recordStaySave/recordSegmentSave/recordSectionSave below; legs use
// recordLegFields. Do not re-add a notes/free-text recorder.
// ============================================================

async function safe(promises: Promise<void>[]): Promise<void> {
  try {
    await Promise.all(promises);
  } catch (err) {
    console.warn("[suggestions] record failed:", (err as Error).message);
  }
}

/**
 * Is this identifier shaped like a flight/train/bus number (public
 * schedule info) rather than a booking reference or free text?
 * Consensus B2 (2026-12-03): a PNR typed into the identifier field
 * must never land in suggestion memory, where it would surface in
 * autocomplete. Accepted shapes:
 *   - airline-style: 2-char carrier code + 1–4 digits (+ optional
 *     letter): "AC001", "9K1822", "JY711", "AC 1058"
 *   - named service: words + number: "HIKARI 641", "ROMANCECAR 17"
 * A 6-char PNR ("XK7P2Q") matches neither.
 */
export function isRecordableIdentifier(value: string): boolean {
  const v = value.trim();
  if (!v) return false;
  if (/^[A-Za-z0-9]{2}\s?\d{1,4}[A-Za-z]?$/.test(v)) return true;
  if (/^[A-Za-z][A-Za-z ]*\s\d{1,4}$/.test(v)) return true;
  return false;
}

/** Modes whose "operator" is a carrier by definition. For
 * transfer/other legs the operator field can hold a person's name
 * (a driver), so it is never recorded there (consensus B2). */
const CARRIER_OPERATOR_MODES = new Set(["flight", "train", "bus"]);

export async function recordLegFields(leg: {
  travelMode?: string | null;
  origin?: string | null;
  destination?: string | null;
  operator?: string | null;
  identifier?: string | null;
}): Promise<void> {
  const tasks: Promise<void>[] = [];
  if (leg.origin) tasks.push(upsertFieldValue({ fieldKey: FIELD_KEYS.LEG_ORIGIN, value: leg.origin }));
  if (leg.destination) tasks.push(upsertFieldValue({ fieldKey: FIELD_KEYS.LEG_DESTINATION, value: leg.destination }));
  // Operator: carrier modes only (unknown mode = legacy caller,
  // record as before). Transfer/other operators can be a driver's
  // name — never recorded, and no airline entity either.
  const recordOperator =
    leg.operator && (!leg.travelMode || CARRIER_OPERATOR_MODES.has(leg.travelMode));
  if (recordOperator) tasks.push(upsertFieldValue({ fieldKey: FIELD_KEYS.LEG_OPERATOR, value: leg.operator! }));
  if (leg.identifier && isRecordableIdentifier(leg.identifier)) {
    tasks.push(upsertFieldValue({ fieldKey: FIELD_KEYS.LEG_IDENTIFIER, value: leg.identifier }));
  }

  // Upsert an airline/operator entity
  if (recordOperator) {
    tasks.push(
      upsertEntity({
        kind: ENTITY_KINDS.AIRLINE,
        canonicalName: leg.operator!,
        identity: {},
      })
    );
  }
  await safe(tasks);
}

// ============================================================
// MOBILE RECORD-ON-SAVE (suggestions on /m, 2026-11-30)
// Change-only recording for the /api/m stay/segment writes.
// The phone handlers call these AFTER the write commits (and
// only when the save wasn't an idempotency replay), so a
// recording failure can never fail or roll back her save.
// Allowlist: stay name/address, cruise line + resort brand
// (catalog-matched values only, consensus B2), segment
// title/location ONLY — never notes/descriptions (they can
// contain client names).
// Values are normalized the same way backfill-suggestions.js
// normalizes them, so phone recording converges on the
// backfilled keys instead of forking them.
// ============================================================

export interface StayRecordValues {
  hotelName?: string | null;
  address?: string | null;
  kind?: string | null;
  cruiseLine?: string | null;
  resortBrand?: string | null;
}

export interface SegmentRecordValues {
  title?: string | null;
  location?: string | null;
}

function normOrNull(value: string | null | undefined, norm: (s: string) => string): string | null {
  if (!value) return null;
  const n = norm(value);
  return n ? n : null;
}

/**
 * Canonical catalog name for a cruise line / resort brand value, or
 * null when it doesn't match the catalog (consensus B2, 2026-12-03).
 * The stay fields are free-text at the API level (the forms offer
 * catalog picks, but nothing enforces them), so only values that
 * match the catalog — case-insensitively — are recorded, under the
 * catalog's own spelling. Free-text values stay out of suggestion
 * memory entirely.
 */
function catalogMatch(
  value: string | null | undefined,
  catalog: { name: string }[]
): string | null {
  if (!value) return null;
  const wanted = value.trim().toLowerCase();
  if (!wanted) return null;
  const hit = catalog.find((c) => c.name.toLowerCase() === wanted);
  return hit ? hit.name : null;
}

export async function recordStaySave(
  oldV: StayRecordValues | null,
  newV: StayRecordValues
): Promise<void> {
  const tasks: Promise<void>[] = [];
  const oldName = normOrNull(oldV?.hotelName, normalizeHotelName);
  const newName = normOrNull(newV.hotelName, normalizeHotelName);
  const oldAddress = normOrNull(oldV?.address, normalizeFreeform);
  const newAddress = normOrNull(newV.address, normalizeFreeform);
  const oldIsCruise = oldV?.kind === "cruise";
  const newIsCruise = newV.kind === "cruise";
  const oldNameKey = oldIsCruise ? FIELD_KEYS.STAY_SHIP : FIELD_KEYS.STAY_HOTEL_NAME;
  const newNameKey = newIsCruise ? FIELD_KEYS.STAY_SHIP : FIELD_KEYS.STAY_HOTEL_NAME;

  if (newName !== oldName || newNameKey !== oldNameKey) {
    if (newName) {
      tasks.push(upsertFieldValue({ fieldKey: newNameKey, value: newName }));
    }
    if (oldName) {
      tasks.push(decrementFieldValue(oldNameKey, oldName));
    }
  }
  if (newAddress !== oldAddress) {
    if (newAddress) {
      tasks.push(upsertFieldValue({ fieldKey: FIELD_KEYS.STAY_ADDRESS, value: newAddress }));
    }
    if (oldAddress) {
      tasks.push(decrementFieldValue(FIELD_KEYS.STAY_ADDRESS, oldAddress));
    }
  }

  // Cruise line / resort brand (consensus B2): catalog values only.
  // Change-only like the other fields; a value that stops matching
  // the catalog (cleared, or edited to free text) decrements the
  // previously recorded catalog name.
  const catalogPairs: [string, string | null, string | null][] = [
    [
      FIELD_KEYS.STAY_CRUISE_LINE,
      catalogMatch(oldV?.cruiseLine, getCruiseLines()),
      catalogMatch(newV.cruiseLine, getCruiseLines()),
    ],
    [
      FIELD_KEYS.STAY_RESORT_BRAND,
      catalogMatch(oldV?.resortBrand, getResortBrands()),
      catalogMatch(newV.resortBrand, getResortBrands()),
    ],
  ];
  for (const [fieldKey, oldValue, newValue] of catalogPairs) {
    if (newValue === oldValue) continue;
    if (newValue) tasks.push(upsertFieldValue({ fieldKey, value: newValue }));
    if (oldValue) tasks.push(decrementFieldValue(fieldKey, oldValue));
  }

  // Hotel entity (address autofill identity) — properties only,
  // never ships. Refresh identity when the name or address moved.
  if (!newIsCruise && newName && (newName !== oldName || newAddress !== oldAddress)) {
    const identity: Record<string, string> = {};
    if (newAddress) identity.address = newAddress;
    tasks.push(
      upsertEntity({ kind: ENTITY_KINDS.HOTEL, canonicalName: newName, identity })
    );
  }
  if (!oldIsCruise && oldName && (oldName !== newName || newIsCruise)) {
    tasks.push(decrementEntity(ENTITY_KINDS.HOTEL, oldName));
  }

  await safe(tasks);
}

export interface SectionRecordValues {
  title?: string | null;
  baseCity?: string | null;
}

/**
 * Change-only section recording (parity fix slice D, 2026-12-01):
 * same allowlist discipline as recordStaySave/recordSegmentSave —
 * title and base city only, recorded after the write commits, and
 * a recording failure never fails the save (safe()).
 */
export async function recordSectionSave(
  oldV: SectionRecordValues | null,
  newV: SectionRecordValues
): Promise<void> {
  const tasks: Promise<void>[] = [];
  const pairs: [string, string | null, string | null][] = [
    [
      FIELD_KEYS.SECTION_TITLE,
      normOrNull(oldV?.title, normalizeFreeform),
      normOrNull(newV.title, normalizeFreeform),
    ],
    [
      FIELD_KEYS.SECTION_BASE_CITY,
      normOrNull(oldV?.baseCity, normalizeFreeform),
      normOrNull(newV.baseCity, normalizeFreeform),
    ],
  ];
  for (const [fieldKey, oldValue, newValue] of pairs) {
    if (newValue === oldValue) continue;
    if (newValue) tasks.push(upsertFieldValue({ fieldKey, value: newValue }));
    if (oldValue) tasks.push(decrementFieldValue(fieldKey, oldValue));
  }
  await safe(tasks);
}

export async function recordSegmentSave(
  oldV: SegmentRecordValues | null,
  newV: SegmentRecordValues
): Promise<void> {
  const tasks: Promise<void>[] = [];
  const pairs: [string, string | null, string | null][] = [
    [
      FIELD_KEYS.SEGMENT_TITLE,
      normOrNull(oldV?.title, normalizeFreeform),
      normOrNull(newV.title, normalizeFreeform),
    ],
    [
      FIELD_KEYS.SEGMENT_LOCATION,
      normOrNull(oldV?.location, normalizeFreeform),
      normOrNull(newV.location, normalizeFreeform),
    ],
  ];
  for (const [fieldKey, oldValue, newValue] of pairs) {
    if (newValue === oldValue) continue;
    if (newValue) tasks.push(upsertFieldValue({ fieldKey, value: newValue }));
    if (oldValue) tasks.push(decrementFieldValue(fieldKey, oldValue));
  }
  await safe(tasks);
}
