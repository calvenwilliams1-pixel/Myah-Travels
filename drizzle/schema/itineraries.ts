import { sqliteTable, text, integer, index } from "drizzle-orm/sqlite-core";
import { sql } from "drizzle-orm";
import { portals } from "./portals";

export const itineraries = sqliteTable(
  "itineraries",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    portalId: integer("portal_id")
      .references(() => portals.id, { onDelete: "set null" }),
    title: text("title").notNull(),
    themePreset: text("theme_preset"),
    fontPairing: text("font_pairing"),
    // Theme packs (0039): pack slug + art overrides JSON. NULL =
    // Classic / pack defaults. Resolved at render (lib/theme/packs).
    themePack: text("theme_pack"),
    themeArt: text("theme_art"),
    timezone: text("timezone"),
    isArchived: integer("is_archived", { mode: "boolean" }).notNull().default(false),
    // Monotonic content version for read-tracking ("updated since
    // they last looked"). Bumped by SQLite triggers on every child
    // table write — see drizzle/migrations/0036_read_tracking.sql —
    // and by updateItinerary (lib/itineraries) when a row-level field
    // (title/theme/font/timezone) actually changes. Never set it to
    // an absolute value from app code; only ever +1.
    revision: integer("revision").notNull().default(1),
    createdAt: text("created_at").default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text("updated_at"),
    deletedAt: text("deleted_at"),
  },
  (table) => ({
    idxPortalId: index("idx_itineraries_portal_id").on(table.portalId),
    idxDeletedAt: index("idx_itineraries_deleted_at").on(table.deletedAt),
  })
);

export const itinerarySections = sqliteTable(
  "itinerary_sections",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    itineraryId: integer("itinerary_id")
      .notNull()
      .references(() => itineraries.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    baseCity: text("base_city"),
    startDate: text("start_date"),
    endDate: text("end_date"),
    position: integer("position").default(0),
    themePresetOverride: text("theme_preset_override"),
    timezone: text("timezone"),
    createdAt: text("created_at").default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => ({
    idxItineraryId: index("idx_sections_itinerary_id").on(table.itineraryId),
  })
);

export const itineraryDays = sqliteTable(
  "itinerary_days",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    sectionId: integer("section_id")
      .notNull()
      .references(() => itinerarySections.id, { onDelete: "cascade" }),
    date: text("date").notNull(),
    dayNumber: integer("day_number").notNull(),
    title: text("title"),
    notes: text("notes"),
    orderMode: text("order_mode").notNull().default("time"),
    position: integer("position").default(0),
  },
  (table) => ({
    idxSectionId: index("idx_days_section_id").on(table.sectionId),
  })
);

export const itinerarySegments = sqliteTable(
  "itinerary_segments",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    dayId: integer("day_id")
      .notNull()
      .references(() => itineraryDays.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    startTime: text("start_time"),
    endTime: text("end_time"),
    title: text("title").notNull(),
    location: text("location"),
    instructions: text("instructions"),
    confirmation: text("confirmation"),
    referenceType: text("reference_type"),
    referenceLabel: text("reference_label"),
    departureAirport: text("departure_airport"),
    arrivalAirport: text("arrival_airport"),
    departureDatetime: text("departure_datetime"),
    arrivalDatetime: text("arrival_datetime"),
    airline: text("airline"),
    flightNumber: text("flight_number"),
    isHighlighted: integer("is_highlighted", { mode: "boolean" }).default(false),
    position: integer("position").default(0),
    manualPosition: integer("manual_position"),
    // Optional card photo (0040): relative uploads path
    // (itinerary-photos/<id>.webp); NULL = no photo.
    imagePath: text("image_path"),
    imageAlt: text("image_alt"),
  },
  (table) => ({
    idxDayId: index("idx_segments_day_id").on(table.dayId),
  })
);

export const itineraryStays = sqliteTable(
  "itinerary_stays",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    sectionId: integer("section_id")
      .notNull()
      .references(() => itinerarySections.id, { onDelete: "cascade" }),
    hotelName: text("hotel_name").notNull(),
    address: text("address"),
    checkInDate: text("check_in_date").notNull(),
    checkOutDate: text("check_out_date").notNull(),
    checkInTime: text("check_in_time"),
    checkOutTime: text("check_out_time"),
    notes: text("notes"),
    // Phase 8 Batch 1: stay kinds. For a cruise, hotelName holds the
    // ship's name (the display name every view already reads).
    kind: text("kind").notNull().default("hotel"),
    cruiseLine: text("cruise_line"),
    cabin: text("cabin"),
    deck: text("deck"),
    embarkPort: text("embark_port"),
    disembarkPort: text("disembark_port"),
    resortBrand: text("resort_brand"),
    mealPlan: text("meal_plan"),
    transfersIncluded: integer("transfers_included", { mode: "boolean" }),
    transfersNote: text("transfers_note"),
    // Port list parsed from a cruise booking confirmation (Batch 3),
    // one port per line — prefills "Lay out sailing days" (Batch 2).
    portsList: text("ports_list"),
    // Optional card photo (0040): relative uploads path; NULL = none.
    imagePath: text("image_path"),
    imageAlt: text("image_alt"),
  },
  (table) => ({
    idxSectionId: index("idx_stays_section_id").on(table.sectionId),
  })
);

export const itineraryTravelLegs = sqliteTable(
  "itinerary_travel_legs",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    segmentId: integer("segment_id")
      .notNull()
      .references(() => itinerarySegments.id, { onDelete: "cascade" }),
    legOrder: integer("leg_order").notNull(),
    travelMode: text("travel_mode").notNull(),
    origin: text("origin"),
    destination: text("destination"),
    departureAt: text("departure_at"),
    arrivalAt: text("arrival_at"),
    originTimezone: text("origin_timezone"),
    destinationTimezone: text("destination_timezone"),
    operator: text("operator"),
    identifier: text("identifier"),
    reference: text("reference"),
  },
  (table) => ({
    idxSegmentId: index("idx_travel_legs_segment_id").on(table.segmentId),
    idxLegOrder: index("idx_travel_legs_leg_order").on(table.segmentId, table.legOrder),
  })
);


export const itineraryBlocks = sqliteTable(
  "itinerary_blocks",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    itineraryId: integer("itinerary_id")
      .notNull()
      .references(() => itineraries.id, { onDelete: "cascade" }),
    sectionId: integer("section_id")
      .references(() => itinerarySections.id, { onDelete: "cascade" }),
    dayId: integer("day_id")
      .references(() => itineraryDays.id, { onDelete: "cascade" }),
    blockType: text("block_type").notNull(),
    slot: text("slot").notNull(),
    position: integer("position").default(0),
    imageUrl: text("image_url"),
    imageAlt: text("image_alt"),
    textContent: text("text_content"),
    variant: text("variant"),
    size: text("size").notNull().default("medium"),
    paletteOverride: text("palette_override"),
    createdAt: text("created_at").default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => ({
    idxItineraryBlocksItineraryId: index("idx_itinerary_blocks_itinerary_id").on(table.itineraryId),
    idxItineraryBlocksSectionId: index("idx_itinerary_blocks_section_id").on(table.sectionId),
    idxItineraryBlocksDayId: index("idx_itinerary_blocks_day_id").on(table.dayId),
  })
);
