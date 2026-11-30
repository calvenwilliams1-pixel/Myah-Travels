import { NextRequest } from "next/server";
import { mobileError, mobileJson, requireMobileAuth } from "@/lib/mobile-api/http";
import { listPeopleForMobile } from "@/lib/mobile-api/clients";

export const dynamic = "force-dynamic";

/** The client book (people records) for the phone's People hub. */
export async function GET(req: NextRequest) {
  try {
    await requireMobileAuth();
    const params = req.nextUrl.searchParams;
    const limitRaw = Number(params.get("limit"));
    const result = await listPeopleForMobile({
      q: params.get("q"),
      cursor: params.get("cursor"),
      limit: Number.isFinite(limitRaw) && limitRaw > 0 ? limitRaw : undefined,
    });
    return mobileJson(result);
  } catch (err) {
    return mobileError(err);
  }
}
