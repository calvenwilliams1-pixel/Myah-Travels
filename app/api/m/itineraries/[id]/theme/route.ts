import { NextRequest } from "next/server";
import { z } from "zod";
import { updateItinerary } from "@/lib/itineraries";
import { mobileError, mobileJson, requireMobileAuth } from "@/lib/mobile-api/http";
import { isThemePackId, serializeThemeArt } from "@/lib/theme/packs";

export const dynamic = "force-dynamic";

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
});

/** PATCH /api/m/itineraries/:id/theme — set the trip's look from /m. */
export async function PATCH(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    await requireMobileAuth();
    const id = Number(params.id);
    if (!id) return mobileJson({ error: "Invalid ID" }, 400);
    const body = await req.json().catch(() => null);
    const parsed = ThemePatchSchema.safeParse(body);
    if (!parsed.success) {
      return mobileJson({ error: parsed.error.errors }, 400);
    }
    await updateItinerary(id, parsed.data);
    return mobileJson({ success: true });
  } catch (err) {
    return mobileError(err);
  }
}
