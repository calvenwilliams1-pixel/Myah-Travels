import { NextRequest } from "next/server";
import { MobileApiError } from "@/lib/mobile-api";
import { mobileError, mobileJson, requireMobileAuth } from "@/lib/mobile-api/http";
import { getPersonDetailForMobile } from "@/lib/mobile-api/clients";

export const dynamic = "force-dynamic";

export async function GET(
  _req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    await requireMobileAuth();
    const id = Number(params.id);
    if (!Number.isInteger(id) || id <= 0) {
      throw new MobileApiError(404, "not_found", "Client not found.");
    }
    const result = await getPersonDetailForMobile(id);
    return mobileJson(result);
  } catch (err) {
    return mobileError(err);
  }
}
