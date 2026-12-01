import { NextRequest } from "next/server";
import {
  getMobileSuggestions,
  parseSuggestionsQuery,
} from "@/lib/mobile-api/suggestions";
import {
  mobileError,
  mobileJson,
  requireMobileAuth,
} from "@/lib/mobile-api/http";

export const dynamic = "force-dynamic";

/**
 * Prefetch for phone autocomplete: the capped suggestion memory
 * for one field. The sheet filters + ranks on-device. Read-only:
 * session auth only, no Origin/Idempotency-Key (house read rules).
 */
export async function GET(req: NextRequest) {
  try {
    await requireMobileAuth();
    const field = parseSuggestionsQuery(
      Object.fromEntries(req.nextUrl.searchParams.entries())
    );
    return mobileJson(await getMobileSuggestions(field));
  } catch (err) {
    return mobileError(err);
  }
}
