import { z } from "zod";
import { isFontPairingId } from "@/lib/theme/font-pairings";
import { isThemePackId, serializeThemeArt } from "@/lib/theme/packs";
import { PhotoAltSchema, PhotoPathSchema } from "@/lib/itinerary-photos-shared";

const SEGMENT_TYPES = ["activity", "travel", "meal", "free_day"] as const;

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

export const CreateItinerarySchema = z.object({
  portalId: z.number(),
  title: z.string().min(1, "Title is required"),
});

export const UpdateItinerarySchema = z.object({
  title: z.string().min(1).optional(),
  themePreset: z.string().nullable().optional(),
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
});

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
  title: z.string().min(1).optional(),
  baseCity: z.string().optional(),
  startDate: z.string().optional(),
  endDate: z.string().optional(),
  themePresetOverride: z.string().nullable().optional(),
  timezone: TimezoneSchema,
});

export const CreateDaySchema = z.object({
  date: z.string().min(1, "Date is required"),
  dayNumber: z.number(),
  title: z.string().optional(),
  notes: z.string().optional(),
});

export const UpdateDaySchema = z.object({
  date: z.string().min(1).optional(),
  title: z.string().optional(),
  notes: z.string().optional(),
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
  position: z.number().optional(),
  imageUrl: z.string().optional(),
  imageAlt: z.string().optional(),
  textContent: z.string().optional(),
  variant: z.enum(BLOCK_VARIANTS).optional(),
  size: z.enum(BLOCK_SIZES).optional(),
  paletteOverride: z.string().nullable().optional(),
});

export const PALETTE_NAMES = [
  "Coastal", "Desert", "Alpine", "Editorial", "Tropical", "Minimal",
] as const;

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
