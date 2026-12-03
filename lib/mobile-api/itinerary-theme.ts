import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { itineraries } from "@/drizzle/schema";
import { updateItinerary } from "@/lib/itineraries";
import { MobileApiError } from "./index";
import type { ActivityActor } from "@/lib/logging";

/**
 * Trip look (theme pack / colour preset / font pairing / timezone)
 * from the phone (bug-hunt pass1-itinerary R8, Risky worklist #26).
 * The route used to call updateItinerary blind: a missing id updated
 * 0 rows and still answered 200 {success:true}. Missing and
 * soft-deleted itineraries are 404 here, the same convention as the
 * sections composites' assertItinerary.
 */

export type ItineraryThemePatch = {
  themePack?: string | null;
  themeArt?: string | null;
  themePreset?: string | null;
  fontPairing?: string | null;
  timezone?: string | null;
};

export async function updateItineraryThemeComposite(
  itineraryId: number,
  data: ItineraryThemePatch,
  actor?: ActivityActor
): Promise<{ status: number; payload: unknown }> {
  const [row] = await db
    .select()
    .from(itineraries)
    .where(eq(itineraries.id, itineraryId))
    .limit(1);
  if (!row || row.deletedAt) {
    throw new MobileApiError(404, "itinerary_not_found", "This trip could not be found.");
  }
  // updateItinerary owns the write (partial patch, revision +1 on a
  // real change only — Risky fix #8); it returns [] when the row is
  // gone, which can only happen if it was deleted between the check
  // above and the write. Same 404 either way.
  const updated = await updateItinerary(itineraryId, data, actor);
  if (updated.length === 0) {
    throw new MobileApiError(404, "itinerary_not_found", "This trip could not be found.");
  }
  return { status: 200, payload: { success: true } };
}
