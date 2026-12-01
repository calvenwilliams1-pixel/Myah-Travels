import { NextRequest } from "next/server";
import { MobileApiError } from "@/lib/mobile-api";
import { withIdempotencyAsync } from "@/lib/mobile-api/people";
import {
  createSnippetComposite,
  listSnippetsForMobile,
  parseCreateSnippet,
} from "@/lib/mobile-api/itinerary-tools";
import {
  checkJsonContentType,
  checkOrigin,
  mobileError,
  mobileJson,
  requireIdempotencyKey,
  requireMobileAuth,
} from "@/lib/mobile-api/http";

export const dynamic = "force-dynamic";

/** Saved instruction notes (desktop SnippetPicker's list). */
export async function GET() {
  try {
    await requireMobileAuth();
    const snippets = await listSnippetsForMobile();
    return mobileJson({ snippets });
  } catch (err) {
    return mobileError(err);
  }
}

/** Save a new reusable note. */
export async function POST(req: NextRequest) {
  try {
    checkJsonContentType(req);
    checkOrigin(req);
    const user = await requireMobileAuth();
    const key = requireIdempotencyKey(req);

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      throw new MobileApiError(400, "bad_request", "Something went wrong. Please try again.");
    }
    const input = parseCreateSnippet(body);

    const result = await withIdempotencyAsync({
      key,
      endpoint: "POST /api/m/snippets",
      userId: user.id,
      body: input,
      execute: () => createSnippetComposite(input),
    });

    return mobileJson(result.payload, result.status, {
      ...(result.replayed ? { "Idempotency-Replayed": "true" } : {}),
    });
  } catch (err) {
    return mobileError(err);
  }
}
