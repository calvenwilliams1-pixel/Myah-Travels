// Toronto wall-time helpers for post scheduling (parity slice B,
// 2026-12-01). Scheduled times are stored as ISO UTC strings; the
// editors show and accept them as America/Toronto wall time via
// <input type="datetime-local">, whose value is a zone-less
// "YYYY-MM-DDTHH:mm" string. These helpers convert between the two
// without a date library, using the platform's own tz database
// (Intl) so DST transitions stay correct on any device.

export const SITE_TIME_ZONE = "America/Toronto";

interface ZoneParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

function partsInZone(date: Date, timeZone: string): ZoneParts {
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const out: Record<string, string> = {};
  for (const part of fmt.formatToParts(date)) {
    if (part.type !== "literal") out[part.type] = part.value;
  }
  return {
    year: Number(out.year),
    month: Number(out.month),
    day: Number(out.day),
    hour: Number(out.hour) % 24,
    minute: Number(out.minute),
    second: Number(out.second),
  };
}

const pad = (n: number) => String(n).padStart(2, "0");

/** ISO instant → "YYYY-MM-DDTHH:mm" wall time in the zone (input value). */
export function isoToZonedInputValue(
  iso: string,
  timeZone: string = SITE_TIME_ZONE
): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const p = partsInZone(date, timeZone);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}`;
}

/**
 * Milliseconds to add to a UTC instant to read its wall time in the
 * zone (e.g. -5h for Toronto in winter).
 */
function zoneOffsetMs(date: Date, timeZone: string): number {
  const p = partsInZone(date, timeZone);
  const wallAsUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  // Truncate the instant to whole seconds — formatToParts has no ms.
  const instantSec = Math.floor(date.getTime() / 1000) * 1000;
  return wallAsUtc - instantSec;
}

/**
 * "YYYY-MM-DDTHH:mm" wall time in the zone → ISO UTC instant.
 * Returns null for anything that isn't a well-formed input value.
 * The offset is resolved at the guessed instant and re-checked once
 * so times near a DST transition land on the right side of it.
 */
export function zonedInputValueToIso(
  value: string,
  timeZone: string = SITE_TIME_ZONE
): string | null {
  const m = value.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (!m) return null;
  const [, y, mo, d, h, mi, s] = m;
  const wallAsUtc = Date.UTC(
    Number(y),
    Number(mo) - 1,
    Number(d),
    Number(h),
    Number(mi),
    Number(s ?? "0")
  );
  // Date.UTC silently rolls overflow values (month 13, hour 25) into
  // neighbouring days — reject anything that doesn't round-trip.
  const check = new Date(wallAsUtc);
  if (
    check.getUTCFullYear() !== Number(y) ||
    check.getUTCMonth() !== Number(mo) - 1 ||
    check.getUTCDate() !== Number(d) ||
    check.getUTCHours() !== Number(h) ||
    check.getUTCMinutes() !== Number(mi)
  ) {
    return null;
  }
  let utc = wallAsUtc - zoneOffsetMs(new Date(wallAsUtc), timeZone);
  utc = wallAsUtc - zoneOffsetMs(new Date(utc), timeZone);
  const date = new Date(utc);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** "Dec 5, 9:00 a.m." style display in the zone. */
export function fmtZonedDateTime(
  iso: string | null | undefined,
  timeZone: string = SITE_TIME_ZONE
): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("en-CA", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone,
  });
}
