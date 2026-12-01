import { upsertFieldValue, decrementFieldValue } from "./field-values";
import { upsertEntity, decrementEntity } from "./entities";
import { FIELD_KEYS, ENTITY_KINDS } from "./field-keys";
import { normalizeFreeform, normalizeHotelName } from "./normalize";

// ============================================================
// RECORDING (Phase 7.8)
// Fire-and-forget helpers called from API routes after a successful
// save. Every failure is caught and logged so a suggestion-system
// problem never breaks a real write.
// ============================================================

async function safe(promises: Promise<void>[]): Promise<void> {
  try {
    await Promise.all(promises);
  } catch (err) {
    console.warn("[suggestions] record failed:", (err as Error).message);
  }
}

export async function recordSegmentFields(segment: {
  title?: string | null;
  location?: string | null;
  referenceLabel?: string | null;
}): Promise<void> {
  const tasks: Promise<void>[] = [];
  if (segment.title) tasks.push(upsertFieldValue({ fieldKey: FIELD_KEYS.SEGMENT_TITLE, value: segment.title }));
  if (segment.location) tasks.push(upsertFieldValue({ fieldKey: FIELD_KEYS.SEGMENT_LOCATION, value: segment.location }));
  if (segment.referenceLabel) tasks.push(upsertFieldValue({ fieldKey: FIELD_KEYS.SEGMENT_REFERENCE_LABEL, value: segment.referenceLabel }));
  await safe(tasks);
}

export async function recordStayFields(stay: {
  hotelName?: string | null;
  address?: string | null;
  notes?: string | null;
  kind?: string | null;
  cruiseLine?: string | null;
  resortBrand?: string | null;
}): Promise<void> {
  const tasks: Promise<void>[] = [];
  const isCruise = stay.kind === "cruise";
  if (stay.hotelName) {
    tasks.push(
      upsertFieldValue({
        fieldKey: isCruise ? FIELD_KEYS.STAY_SHIP : FIELD_KEYS.STAY_HOTEL_NAME,
        value: stay.hotelName,
      })
    );
  }
  if (stay.address) tasks.push(upsertFieldValue({ fieldKey: FIELD_KEYS.STAY_ADDRESS, value: stay.address }));
  if (stay.notes) tasks.push(upsertFieldValue({ fieldKey: FIELD_KEYS.STAY_NOTES, value: stay.notes }));
  if (stay.cruiseLine) tasks.push(upsertFieldValue({ fieldKey: FIELD_KEYS.STAY_CRUISE_LINE, value: stay.cruiseLine }));
  if (stay.resortBrand) tasks.push(upsertFieldValue({ fieldKey: FIELD_KEYS.STAY_RESORT_BRAND, value: stay.resortBrand }));

  // Upsert a hotel entity with identity metadata — properties only;
  // a ship is not a hotel and must not land in the hotel memory.
  if (stay.hotelName && !isCruise) {
    const identity: Record<string, string> = {};
    if (stay.address) identity.address = stay.address;
    tasks.push(
      upsertEntity({
        kind: ENTITY_KINDS.HOTEL,
        canonicalName: stay.hotelName,
        identity,
      })
    );
  }
  await safe(tasks);
}

export async function recordLegFields(leg: {
  origin?: string | null;
  destination?: string | null;
  operator?: string | null;
  identifier?: string | null;
}): Promise<void> {
  const tasks: Promise<void>[] = [];
  if (leg.origin) tasks.push(upsertFieldValue({ fieldKey: FIELD_KEYS.LEG_ORIGIN, value: leg.origin }));
  if (leg.destination) tasks.push(upsertFieldValue({ fieldKey: FIELD_KEYS.LEG_DESTINATION, value: leg.destination }));
  if (leg.operator) tasks.push(upsertFieldValue({ fieldKey: FIELD_KEYS.LEG_OPERATOR, value: leg.operator }));
  if (leg.identifier) tasks.push(upsertFieldValue({ fieldKey: FIELD_KEYS.LEG_IDENTIFIER, value: leg.identifier }));

  // Upsert an airline/operator entity
  if (leg.operator) {
    tasks.push(
      upsertEntity({
        kind: ENTITY_KINDS.AIRLINE,
        canonicalName: leg.operator,
        identity: {},
      })
    );
  }
  await safe(tasks);
}

export async function recordSectionFields(section: {
  title?: string | null;
  baseCity?: string | null;
}): Promise<void> {
  const tasks: Promise<void>[] = [];
  if (section.title) tasks.push(upsertFieldValue({ fieldKey: FIELD_KEYS.SECTION_TITLE, value: section.title }));
  if (section.baseCity) tasks.push(upsertFieldValue({ fieldKey: FIELD_KEYS.SECTION_BASE_CITY, value: section.baseCity }));
  await safe(tasks);
}

export async function recordDayFields(day: { title?: string | null }): Promise<void> {
  const tasks: Promise<void>[] = [];
  if (day.title) tasks.push(upsertFieldValue({ fieldKey: FIELD_KEYS.DAY_TITLE, value: day.title }));
  await safe(tasks);
}

// ============================================================
// MOBILE RECORD-ON-SAVE (suggestions on /m, 2026-11-30)
// Change-only recording for the /api/m stay/segment writes.
// The phone handlers call these AFTER the write commits (and
// only when the save wasn't an idempotency replay), so a
// recording failure can never fail or roll back her save.
// Allowlist: stay name/address, segment title/location ONLY —
// never notes/descriptions (they can contain client names).
// Values are normalized the same way backfill-suggestions.js
// normalizes them, so phone recording converges on the
// backfilled keys instead of forking them.
// ============================================================

export interface StayRecordValues {
  hotelName?: string | null;
  address?: string | null;
  kind?: string | null;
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
