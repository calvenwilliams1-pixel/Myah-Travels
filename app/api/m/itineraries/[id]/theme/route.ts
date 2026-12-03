import { NextRequest } from "next/server";
import { z } from "zod";
import { withIdempotencyAsync } from "@/lib/mobile-api/people";
import { updateItineraryThemeComposite } from "@/lib/mobile-api/itinerary-theme";
import {
  checkJsonContentType,
  checkOrigin,
  mobileError,
  mobileJson,
  requireIdempotencyKey,
  requireMobileAuth,
} from "@/lib/mobile-api/http";
import { isThemePackId, serializeThemeArt } from "@/lib/theme/packs";
import { isFontPairingId } from "@/lib/theme/font-pairings";
import { PALETTES } from "@/lib/theme/palettes";

export const dynamic = "force-dynamic";

const PALETTE_NAMES = PALETTES.map((p) => p.name);

function isValidTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

const ThemePatchSchema = z.object({
  themePack: z
    .string()
    .refine((v) => isThemePackId(v), { message: "Unknown theme pack" })
    .nullable()
    .optional(),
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
  // Parity fix slice D: the desktop editor's per-itinerary colour
  // preset, font pairing and trip timezone, mirrored to /m. Same
  // stored fields, same validation as the desktop schemas.
  themePreset: z
    .string()
    .refine((v) => PALETTE_NAMES.includes(v), { message: "Unknown colour set" })
    .nullable()
    .optional(),
  fontPairing: z
    .string()
    .refine((v) => isFontPairingId(v), { message: "Unknown font pairing" })
    .nullable()
    .optional(),
  timezone: z
    .string()
    .refine(isValidTimezone, { message: "Pick a timezone from the list." })
    .nullable()
    .optional(),
});

/**
 * PATCH /api/m/itineraries/:id/theme — set the trip's look from /m.
 * Carries the standard /api/m mutation contract (Origin +
 * Idempotency-Key, claim-first idempotent execution) like every
 * sibling route; a missing or soft-deleted itinerary is a 404
 * (bug-hunt pass1-itinerary R8).
 */
export async function PATCH(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    checkJsonContentType(req);
    checkOrigin(req);
    const user = await requireMobileAuth();
    const key = requireIdempotencyKey(req);
    const id = Number(params.id);
    if (!id) return mobileJson({ error: "Invalid ID" }, 400);
    const body = await req.json().catch(() => null);
    const parsed = ThemePatchSchema.safeParse(body);
    if (!parsed.success) {
      return mobileJson({ error: parsed.error.errors }, 400);
    }

    const result = await withIdempotencyAsync({
      key,
      endpoint: `PATCH /api/m/itineraries/${id}/theme`,
      userId: user.id,
      body: parsed.data,
      execute: () => updateItineraryThemeComposite(id, parsed.data, { userId: user.id, via: "m" }),
    });

    return mobileJson(result.payload, result.status, {
      ...(result.replayed ? { "Idempotency-Replayed": "true" } : {}),
    });
  } catch (err) {
    return mobileError(err);
  }
}
