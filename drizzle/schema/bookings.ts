import { sqliteTable, text, integer, real, index } from "drizzle-orm/sqlite-core";
import { sql } from "drizzle-orm";
import { itineraries } from "./itineraries";

// ============================================================
// BOOKINGS (0046) — ClientLinq booking sheets, Step A.
// Agent-only working records behind the click-to-copy sheet
// Myah uses while keying a booking into TTAND's ClientLinq.
// Deliberately separate from itineraries: a booking may link
// to one (prefill source) but never requires one, because she
// sometimes invoices before an itinerary exists.
// copiedFields is a JSON array of sheet field keys already
// pasted into ClientLinq, so an interrupted invoice resumes.
// Pricing columns are agent-only working numbers and must
// NEVER render on any client surface. No passport / DOB /
// citizenship / card data is stored here — by design.
// ============================================================

export const bookings = sqliteTable(
  "bookings",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    // Who booked it. A label only today (always "Myah"); kept so a
    // future team iteration doesn't need a schema change.
    bookedBy: text("booked_by").notNull().default("Myah"),
    clientName: text("client_name"),
    paxNames: text("pax_names"),
    tripStart: text("trip_start"),
    tripEnd: text("trip_end"),
    itineraryId: integer("itinerary_id").references(() => itineraries.id, {
      onDelete: "set null",
    }),
    // Reserved for the Step B confirmation parser (pasted source).
    sourceBlob: text("source_blob"),
    copiedFields: text("copied_fields"),
    createdAt: text("created_at").default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text("updated_at"),
  },
  (table) => ({
    idxItineraryId: index("idx_bookings_itinerary_id").on(table.itineraryId),
  })
);

export const bookingReservations = sqliteTable(
  "booking_reservations",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    bookingId: integer("booking_id")
      .notNull()
      .references(() => bookings.id, { onDelete: "cascade" }),
    sortOrder: integer("sort_order").notNull().default(0),
    supplierName: text("supplier_name"),
    confirmationNumber: text("confirmation_number"),
    productType: text("product_type"),
    departDate: text("depart_date"),
    departTime: text("depart_time"),
    departCity: text("depart_city"),
    returnDate: text("return_date"),
    returnTime: text("return_time"),
    returnCity: text("return_city"),
    propertyName: text("property_name"),
    roomServiceText: text("room_service_text"),
    flightDetails: text("flight_details"),
    remarks: text("remarks"),
    // Agent-only pricing (optional, never blocking, never client-side).
    publishedFare: real("published_fare"),
    sellingFare: real("selling_fare"),
    taxAmount: real("tax_amount"),
    commission: real("commission"),
    createdAt: text("created_at").default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text("updated_at"),
  },
  (table) => ({
    idxBookingId: index("idx_booking_reservations_booking_id").on(table.bookingId),
  })
);
