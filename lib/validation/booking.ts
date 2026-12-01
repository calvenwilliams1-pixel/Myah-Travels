import { z } from "zod";

/**
 * Booking sheet input validation (Step A). Bounds exist to keep
 * junk out of an agent-only working record; nothing here is
 * client-visible. Pricing is optional and never blocking.
 */

const ShortText = z.string().max(200).nullable().optional();
const LongText = z.string().max(2000).nullable().optional();
const Money = z.number().finite().min(-1000000).max(1000000).nullable().optional();

export const ReservationInputSchema = z.object({
  id: z.number().int().positive().nullable().optional(),
  supplierName: ShortText,
  confirmationNumber: ShortText,
  productType: ShortText,
  departDate: ShortText,
  departTime: ShortText,
  departCity: ShortText,
  returnDate: ShortText,
  returnTime: ShortText,
  returnCity: ShortText,
  propertyName: ShortText,
  roomServiceText: LongText,
  flightDetails: LongText,
  remarks: LongText,
  publishedFare: Money,
  sellingFare: Money,
  taxAmount: Money,
  commission: Money,
});

export const BookingUpdateSchema = z.object({
  bookedBy: z.string().min(1).max(100).optional(),
  clientName: ShortText,
  paxNames: LongText,
  tripStart: ShortText,
  tripEnd: ShortText,
  reservations: z.array(ReservationInputSchema).max(50).optional(),
});

export const CreateBookingSchema = z.object({
  fromItineraryId: z.number().int().positive().optional(),
});

export const CopiedToggleSchema = z.object({
  fieldKey: z.string().min(1).max(120),
  copied: z.boolean(),
});
