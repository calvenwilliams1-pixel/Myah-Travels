import { NextRequest } from "next/server";
import { listRemovedForItinerary } from "@/lib/mobile-api";
import { mobileError, mobileJson, requireMobileAuth } from "@/lib/mobile-api/http";

export const dynamic = "force-dynamic";

/** "Recently removed" list for a trip (7-day undo window). */
export async function GET(
  _req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    await requireMobileAuth();
    const removed = await listRemovedForItinerary(Number(params.id));
    return mobileJson({ removed });
  } catch (err) {
    return mobileError(err);
  }
}
