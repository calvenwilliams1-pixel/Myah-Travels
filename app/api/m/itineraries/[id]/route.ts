import { NextRequest } from "next/server";
import { getItineraryForMobile } from "@/lib/mobile-api";
import { mobileError, mobileJson, requireMobileAuth } from "@/lib/mobile-api/http";

export const dynamic = "force-dynamic";

export async function GET(
  _req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    await requireMobileAuth();
    const payload = await getItineraryForMobile(Number(params.id));
    return mobileJson(payload);
  } catch (err) {
    return mobileError(err);
  }
}
