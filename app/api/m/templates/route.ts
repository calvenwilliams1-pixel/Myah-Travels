import { NextRequest } from "next/server";
import { mobileError, mobileJson, requireMobileAuth } from "@/lib/mobile-api/http";
import { listTemplatesForMobile } from "@/lib/mobile-api/templates";

export const dynamic = "force-dynamic";

/**
 * Post templates for the phone's "start from a template" list.
 * Same backend as the desktop editor; each entry says whether the
 * phone can edit posts started from it.
 */
export async function GET(_req: NextRequest) {
  try {
    await requireMobileAuth();
    const result = await listTemplatesForMobile();
    return mobileJson(result);
  } catch (err) {
    return mobileError(err);
  }
}
