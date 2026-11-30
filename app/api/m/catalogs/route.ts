import { getMobileCatalogs } from "@/lib/mobile-api/stays";
import { mobileError, mobileJson, requireMobileAuth } from "@/lib/mobile-api/http";

export const dynamic = "force-dynamic";

/** Pickers for the stay sheet: cruise lines+ships, resort brands,
 * and recently used stay names. */
export async function GET() {
  try {
    await requireMobileAuth();
    return mobileJson(await getMobileCatalogs());
  } catch (err) {
    return mobileError(err);
  }
}
