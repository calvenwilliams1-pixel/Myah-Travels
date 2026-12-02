import { z } from "zod";
import { isFontPairingId } from "@/lib/theme/font-pairings";
import { isThemePackId, serializeThemeArt } from "@/lib/theme/packs";
import { PhotoAltSchema, PhotoPathSchema } from "@/lib/itinerary-photos-shared";

const SEGMENT_TYPES = ["activity", "travel", "meal", "free_day"] as const;

export const PALETTE_NAMES = [
  "Coastal", "Desert", "Alpine", "Editorial", "Tropical", "Minimal",
] as const;

/**
 * IANA timezone validator. Rejects any string that Intl.DateTimeFormat
 * cannot instantiate with. Null = "inherit from parent" (section) or
 * "Auto / fallback to UTC" (itinerary). Undefined = no change on update.
 */
const TimezoneSchema = z.string().refine(
  (tz) => {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: tz });
      return true;
    } catch {
      return false;
    }
  },
  { message: "Invalid IANA timezone" }
).nullable().optional();

// =====================================================================
// Desktop PATCH validation (Risky fix #7, 2026-12-02; bug-hunt pass2 R2)
// =====================================================================
// The desktop stay/segment PATCH routes used to pass the raw JSON body
// straight into Drizzle .set(): no zod, no date checks, no caps, and any
// real column name (sectionId, dayId, …) was mass-assignable — an FK
// crash (500) was the only thing stopping a bad write. The /api/m
// equivalents are .strict() zod with real-date checks, so a desktop
// typo could store dates the phone could never write and then couldn't
// repair (its editor 422s on save until the field is fixed).
//
// The Update* schemas below are the desktop PATCH contract. They mirror
// the /api/m patch schemas (lib/mobile-api: patchStaySchema,
// patchSegmentSchema, patchSectionSchema) — strict objects, real-date
// validation, the same string caps and plain-words messages — plus the
// desktop-only fields the phone sheets don't carry (segment flight
// fields, confirmation/reference, highlight). Unknown fields are
// rejected (400) instead of reaching .set(); invalid values are 422
// with plain words. expectedRevision never reaches these schemas: the
// conflict guard (lib/itineraries/conflict.ts) strips it first.
//
// Desktop autosave clears a nullable field by sending "" (the phone
// sheets send null), so clearable fields accept ""/null and store null
// — never "". Required fields (names, stay/day dates) reject "".
//
// Cross-field rules (check-out after check-in, end after start, …) only
// fire when both sides are in the same patch, exactly like /api/m: the
// desktop editor saves one field at a time, so a single-field save is
// never blocked by a stored value the user is about to fix next.

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
// Wall-clock datetime as stored ("YYYY-MM-DDTHH:MM", seconds tolerated —
// seeded legs carry ":00"; the datetime-local inputs send no seconds).
const DATETIME_RE = /^\d{4}-\d{2}-\d{2}[T ]([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;

function isRealDate(s: string): boolean {
  const [y, m, d] = s.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
  );
}

function isRealDateTime(s: string): boolean {
  return isRealDate(s.slice(0, 10));
}

function isValidTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** Required name/title on a patch: trimmed, non-empty, capped. */
const requiredText = (max: number, emptyMessage: string, maxMessage: string) =>
  z.string().trim().min(1, emptyMessage).max(max, maxMessage).optional();

/** Nullable text on a patch: ""/null clears (stores null), else trimmed + capped. */
const clearableText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .optional()
    .transform((v) => (v === undefined ? undefined : v === null || v === "" ? null : v));

/** Required calendar date on a patch (real-date checked per schema). */
const requiredDate = (message: string) =>
  z.string().regex(DATE_RE, message).optional();

/** Nullable calendar date: ""/null clears, else YYYY-MM-DD (real-date checked per schema). */
const clearableDate = (message: string) =>
  z
    .union([z.literal(""), z.string().regex(DATE_RE, message), z.null()])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === null || v === "" ? null : v));

/** Nullable HH:MM time: ""/null clears (the /api/m message). */
const clearableTime = z
  .union([z.literal(""), z.string().regex(TIME_RE, "Use a time like 09:30."), z.null()])
  .optional()
  .transform((v) => (v === undefined ? undefined : v === null || v === "" ? null : v));

/** Nullable wall-clock datetime: ""/null clears (real-date checked per schema). */
const clearableDateTime = z
  .union([
    z.literal(""),
    z.string().regex(DATETIME_RE, "Pick a date and time."),
    z.null(),
  ])
  .optional()
  .transform((v) => (v === undefined ? undefined : v === null || v === "" ? null : v));

/** Nullable IANA timezone for legs: ""/null clears (the /api/m message). */
const clearableTimezone = z
  .union([
    z.literal(""),
    z.string().refine(isValidTimezone, { message: "Pick a timezone from the list." }),
    z.null(),
  ])
  .optional()
  .transform((v) => (v === undefined ? undefined : v === null || v === "" ? null : v));

/** Palette-name field (theme preset / override): a known palette or null. */
const paletteField = (message: string) =>
  z
    .string()
    .refine((v) => (PALETTE_NAMES as readonly string[]).includes(v), { message })
    .nullable()
    .optional();

/**
 * Map a desktop PATCH zod failure to the route response: unknown fields
 * are a 400 (the request itself is malformed for this endpoint), every
 * other validation failure is a 422 with plain words (mirroring /api/m).
 * `error` is the first plain-words message; `fields` carries one message
 * per field for clients that want to point at the input.
 */
export function desktopPatchErrorBody(error: z.ZodError): {
  status: number;
  body: { error: string; fields: Record<string, string> };
} {
  const fields: Record<string, string> = {};
  let hasUnknown = false;
  for (const issue of error.issues) {
    if (issue.code === "unrecognized_keys") hasUnknown = true;
    const key = String(issue.path[0] ?? "body");
    if (!fields[key]) fields[key] = issue.message;
  }
  const first = Object.values(fields)[0] ?? "Please check what you entered.";
  return {
    status: hasUnknown ? 400 : 422,
    body: {
      error: hasUnknown ? "Some of those fields can't be changed here." : first,
      fields,
    },
  };
}

export const CreateItinerarySchema = z.object({
  portalId: z.number(),
  title: z.string().min(1, "Title is required"),
});

export const UpdateItinerarySchema = z.object({
  title: requiredText(120, "Give this trip a name.", "Keep the name under 120 characters."),
  themePreset: paletteField("Unknown colour set"),
  fontPairing: z
    .string()
    .refine((v) => isFontPairingId(v), { message: "Unknown font pairing" })
    .nullable()
    .optional(),
  timezone: TimezoneSchema,
  themePack: z
    .string()
    .refine((v) => isThemePackId(v), { message: "Unknown theme pack" })
    .nullable()
    .optional(),
  // Stored as JSON text; validated + size-capped by serializeThemeArt.
  themeArt: z
    .union([z.string(), z.record(z.unknown())])
    .transform((v) => {
      if (typeof v !== "string") return serializeThemeArt(v);
      try {
        return serializeThemeArt(JSON.parse(v));
      } catch {
        return null;
      }
    })
    .refine((v) => v !== null, { message: "Invalid theme art" })
    .nullable()
    .optional(),
}).strict();

export const CreateSectionSchema = z.object({
  title: z.string().min(1, "Title is required"),
  baseCity: z.string().optional(),
  startDate: z.string().optional(),
  endDate: z.string().optional(),
  timezone: TimezoneSchema,
}).refine(
  (data) => {
    if (data.startDate && data.endDate) {
      return data.startDate <= data.endDate;
    }
    return true;
  },
  { message: "End date must be after start date" }
);

export const UpdateSectionSchema = z.object({
  title: requiredText(120, "Give this part of the trip a name.", "Keep the name under 120 characters."),
  baseCity: clearableText(120),
  startDate: clearableDate("Pick the start date."),
  endDate: clearableDate("Pick the end date."),
  themePresetOverride: paletteField("Pick colours from the list."),
  timezone: TimezoneSchema,
}).strict().superRefine((v, ctx) => {
  if (v.startDate && !isRealDate(v.startDate)) {
    ctx.addIssue({ code: "custom", path: ["startDate"], message: "That date doesn't exist." });
  }
  if (v.endDate && !isRealDate(v.endDate)) {
    ctx.addIssue({ code: "custom", path: ["endDate"], message: "That date doesn't exist." });
  }
  if (v.startDate && v.endDate && v.endDate < v.startDate) {
    ctx.addIssue({
      code: "custom",
      path: ["endDate"],
      message: "The end date has to be after the start date.",
    });
  }
});

export const CreateDaySchema = z.object({
  date: z.string().min(1, "Date is required"),
  dayNumber: z.number(),
  title: z.string().optional(),
  notes: z.string().optional(),
});

export const UpdateDaySchema = z.object({
  date: requiredDate("Pick a day on the trip."),
  title: clearableText(120),
  notes: clearableText(2000),
}).strict().superRefine((v, ctx) => {
  if (v.date && !isRealDate(v.date)) {
    ctx.addIssue({ code: "custom", path: ["date"], message: "That date doesn't exist." });
  }
});

export const CreateSegmentSchema = z.object({
  type: z.enum(SEGMENT_TYPES),
  startTime: z.string().optional(),
  endTime: z.string().optional(),
  title: z.string().min(1, "Title is required"),
  location: z.string().optional(),
  instructions: z.string().optional(),
  confirmation: z.string().optional(),
  referenceType: z.enum(["record_locator", "booking_number", "confirmation", "other"]).optional(),
  referenceLabel: z.string().optional(),
  departureAirport: z.string().optional(),
  arrivalAirport: z.string().optional(),
  departureDatetime: z.string().optional(),
  arrivalDatetime: z.string().optional(),
  airline: z.string().optional(),
  flightNumber: z.string().optional(),
  imagePath: PhotoPathSchema,
  imageAlt: PhotoAltSchema,
})
.refine(
  (data) => {
    if (data.type !== "travel") {
      const hasFlightFields = data.departureAirport || data.arrivalAirport ||
        data.departureDatetime || data.arrivalDatetime ||
        data.airline || data.flightNumber;
      return !hasFlightFields;
    }
    return true;
  },
  { message: "Flight fields can only be set on travel segments" }
)
.refine(
  (data) => {
    if (data.type === "travel" && data.departureDatetime && data.arrivalDatetime) {
      return new Date(data.departureDatetime) < new Date(data.arrivalDatetime);
    }
    return true;
  },
  { message: "Arrival must be after departure" }
)
.refine(
  (data) => {
    if (data.startTime && data.endTime) {
      return data.startTime < data.endTime;
    }
    return true;
  },
  { message: "End time must be after start time" }
);

/**
 * Desktop segment PATCH. Mirrors /api/m patchSegmentSchema (title/time/
 * location caps and messages, photo fields) plus the desktop-only
 * fields the phone sheet doesn't carry: flight details, the typed
 * reference + confirmation value, and the highlight flag. The phone's
 * `description` is the same stored column as desktop `instructions`;
 * the desktop editor sends `instructions`, so that is the field here.
 */
export const UpdateSegmentSchema = z.object({
  type: z.enum(SEGMENT_TYPES).optional(),
  title: requiredText(120, "Please give it a name.", "Keep the name under 120 characters."),
  startTime: clearableTime,
  endTime: clearableTime,
  location: clearableText(200),
  instructions: clearableText(2000),
  confirmation: clearableText(100),
  referenceType: z
    .union([
      z.literal(""),
      z.enum(["record_locator", "booking_number", "confirmation", "other"]),
      z.null(),
    ])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === null || v === "" ? null : v)),
  referenceLabel: clearableText(80),
  departureAirport: clearableText(120),
  arrivalAirport: clearableText(120),
  departureDatetime: clearableDateTime,
  arrivalDatetime: clearableDateTime,
  airline: clearableText(120),
  flightNumber: clearableText(30),
  isHighlighted: z.boolean().optional(),
  imagePath: PhotoPathSchema,
  imageAlt: PhotoAltSchema,
}).strict().superRefine((v, ctx) => {
  if (v.departureDatetime && !isRealDateTime(v.departureDatetime)) {
    ctx.addIssue({ code: "custom", path: ["departureDatetime"], message: "That date doesn't exist." });
  }
  if (v.arrivalDatetime && !isRealDateTime(v.arrivalDatetime)) {
    ctx.addIssue({ code: "custom", path: ["arrivalDatetime"], message: "That date doesn't exist." });
  }
  if (v.startTime && v.endTime && v.endTime <= v.startTime) {
    ctx.addIssue({
      code: "custom",
      path: ["endTime"],
      message: "The end time has to be after the start time.",
    });
  }
  if (v.departureDatetime && v.arrivalDatetime) {
    const dep = new Date(v.departureDatetime.replace(" ", "T"));
    const arr = new Date(v.arrivalDatetime.replace(" ", "T"));
    if (!(dep < arr)) {
      ctx.addIssue({
        code: "custom",
        path: ["arrivalDatetime"],
        message: "Arrival must be after departure",
      });
    }
  }
});

export const STAY_KINDS = ["hotel", "resort", "cruise"] as const;

export const CreateStaySchema = z.object({
  hotelName: z.string().min(1, "A name is required (hotel, resort, or ship)"),
  address: z.string().optional(),
  checkInDate: z.string().min(1, "Check-in date is required"),
  checkOutDate: z.string().min(1, "Check-out date is required"),
  checkInTime: z.string().optional(),
  checkOutTime: z.string().optional(),
  notes: z.string().optional(),
  kind: z.enum(STAY_KINDS).optional(),
  cruiseLine: z.string().optional(),
  cabin: z.string().optional(),
  deck: z.string().optional(),
  embarkPort: z.string().optional(),
  disembarkPort: z.string().optional(),
  resortBrand: z.string().optional(),
  mealPlan: z.string().optional(),
  transfersIncluded: z.boolean().optional(),
  transfersNote: z.string().optional(),
  portsList: z.string().optional(),
  imagePath: PhotoPathSchema,
  imageAlt: PhotoAltSchema,
}).refine(
  (data) => data.checkInDate < data.checkOutDate,
  { message: "Check-out must be after check-in" }
);

/**
 * Desktop stay PATCH. Mirrors /api/m patchStaySchema field-for-field
 * (same caps and messages); the only difference is clear semantics —
 * desktop autosave sends "" to clear, which stores null here, where
 * the phone's blank means "leave it" (see lib/mobile-api/stays.ts).
 */
export const UpdateStaySchema = z.object({
  kind: z.enum(STAY_KINDS).optional(),
  hotelName: requiredText(160, "Give the stay a name.", "Keep the name under 160 characters."),
  checkInDate: requiredDate("Pick the check-in date."),
  checkOutDate: requiredDate("Pick the check-out date."),
  checkInTime: clearableTime,
  checkOutTime: clearableTime,
  address: clearableText(300),
  notes: clearableText(2000),
  mealPlan: clearableText(80),
  transfersIncluded: z.boolean().nullable().optional(),
  transfersNote: clearableText(200),
  cruiseLine: clearableText(120),
  cabin: clearableText(80),
  deck: clearableText(80),
  embarkPort: clearableText(120),
  disembarkPort: clearableText(120),
  resortBrand: clearableText(120),
  portsList: clearableText(4000),
  imagePath: PhotoPathSchema,
  imageAlt: PhotoAltSchema,
}).strict().superRefine((v, ctx) => {
  if (v.checkInDate && !isRealDate(v.checkInDate)) {
    ctx.addIssue({ code: "custom", path: ["checkInDate"], message: "That date doesn't exist." });
  }
  if (v.checkOutDate && !isRealDate(v.checkOutDate)) {
    ctx.addIssue({ code: "custom", path: ["checkOutDate"], message: "That date doesn't exist." });
  }
  if (v.checkInDate && v.checkOutDate && v.checkOutDate < v.checkInDate) {
    ctx.addIssue({
      code: "custom",
      path: ["checkOutDate"],
      message: "Check-out has to be after check-in.",
    });
  }
});

export const AttachItinerarySchema = z.object({
  itineraryId: z.number(),
});


const TRAVEL_MODES = ["flight", "train", "bus", "transfer", "other"] as const;

export const CreateLegSchema = z.object({
  travelMode: z.enum(TRAVEL_MODES),
  origin: z.string().optional(),
  destination: z.string().optional(),
  departureAt: z.string().optional(),
  arrivalAt: z.string().optional(),
  originTimezone: z.string().optional(),
  destinationTimezone: z.string().optional(),
  operator: z.string().optional(),
  identifier: z.string().optional(),
  reference: z.string().optional(),
});

export const UpdateLegSchema = z.object({
  travelMode: z.enum(TRAVEL_MODES).optional(),
  origin: clearableText(200),
  destination: clearableText(200),
  departureAt: clearableDateTime,
  arrivalAt: clearableDateTime,
  originTimezone: clearableTimezone,
  destinationTimezone: clearableTimezone,
  operator: clearableText(120),
  identifier: clearableText(60),
  reference: clearableText(100),
}).strict().superRefine((v, ctx) => {
  if (v.departureAt && !isRealDateTime(v.departureAt)) {
    ctx.addIssue({ code: "custom", path: ["departureAt"], message: "That date doesn't exist." });
  }
  if (v.arrivalAt && !isRealDateTime(v.arrivalAt)) {
    ctx.addIssue({ code: "custom", path: ["arrivalAt"], message: "That date doesn't exist." });
  }
  if (v.departureAt && v.arrivalAt) {
    const dep = new Date(v.departureAt.replace(" ", "T"));
    const arr = new Date(v.arrivalAt.replace(" ", "T"));
    if (!(dep < arr)) {
      ctx.addIssue({
        code: "custom",
        path: ["arrivalAt"],
        message: "Arrival has to be after departure.",
      });
    }
  }
});


const BLOCK_TYPES = ["image", "callout", "notice"] as const;
const BLOCK_SLOTS = ["before-day", "after-morning", "after-afternoon", "after-evening"] as const;
const BLOCK_SIZES = ["small", "medium", "full"] as const;
const BLOCK_VARIANTS = ["tip", "warning", "info"] as const;

export const CreateItineraryBlockSchema = z.object({
  itineraryId: z.number(),
  sectionId: z.number().nullable().optional(),
  dayId: z.number().nullable().optional(),
  blockType: z.enum(BLOCK_TYPES),
  slot: z.enum(BLOCK_SLOTS),
  imageUrl: z.string().optional(),
  imageAlt: z.string().optional(),
  textContent: z.string().optional(),
  variant: z.enum(BLOCK_VARIANTS).optional(),
  size: z.enum(BLOCK_SIZES).optional(),
  paletteOverride: z.string().nullable().optional(),
  position: z.number().optional(),
})
.refine((data) => {
  const hasSection = data.sectionId != null;
  const hasDay = data.dayId != null;
  return hasSection !== hasDay;
}, { message: "Block must belong to exactly one of sectionId or dayId" });

export const UpdateItineraryBlockSchema = z.object({
  slot: z.enum(BLOCK_SLOTS).optional(),
  position: z.number().int().min(0).optional(),
  imageUrl: clearableText(1000),
  imageAlt: clearableText(200),
  textContent: clearableText(2000),
  variant: z.enum(BLOCK_VARIANTS).optional(),
  size: z.enum(BLOCK_SIZES).optional(),
  paletteOverride: paletteField("Pick colours from the list."),
}).strict();

export const UpdateItineraryThemeSchema = z.object({
  themePreset: z.union([z.enum(PALETTE_NAMES), z.null()]).optional(),
});

export const UpdateSectionThemeOverrideSchema = z.object({
  themePresetOverride: z.union([z.enum(PALETTE_NAMES), z.null()]).optional(),
});


const TRAVEL_MODES_BULK = ["flight", "train", "bus", "transfer", "other"] as const;

export const BulkAddSegmentSchema = z.object({
  type: z.enum(["activity", "travel", "meal", "free_day"]),
  startTime: z.string().optional(),
  endTime: z.string().optional(),
  title: z.string().min(1, "Title is required"),
  location: z.string().optional(),
  instructions: z.string().optional(),
  leg: z.object({
    travelMode: z.enum(TRAVEL_MODES_BULK),
    origin: z.string().optional(),
    destination: z.string().optional(),
    departureAt: z.string().optional(),
    arrivalAt: z.string().optional(),
    operator: z.string().optional(),
    identifier: z.string().optional(),
    reference: z.string().optional(),
  }).optional(),
});

export const BulkAddRequestSchema = z.object({
  segments: z.array(BulkAddSegmentSchema).min(1, "At least one segment required"),
});
