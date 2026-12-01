import { z } from "zod";

/**
 * Telemetry payload the phone attaches to a save: which fields
 * came from a tapped suggestion vs were typed fresh. Leaf module
 * (no imports from ./index) so index.ts and stays.ts can embed
 * the schema without a circular import.
 */
const suggEntrySchema = z
  .object({
    field: z.string().min(1).max(60),
    event: z.enum(["accepted", "typed_fresh"]),
    value: z.string().max(200).optional(),
  })
  .strict();

export const suggSchema = z.array(suggEntrySchema).max(4).optional();

export type SuggEntry = z.infer<typeof suggEntrySchema>;
