import { NextRequest } from "next/server";
import { MobileApiError, withIdempotency } from "@/lib/mobile-api";
import {
  checkJsonContentType,
  checkOrigin,
  mobileError,
  mobileJson,
  requireIdempotencyKey,
  requireMobileAuth,
} from "@/lib/mobile-api/http";
import {
  createNotepadComposite,
  listNotepadForMobile,
  parseCreateNotepad,
  preparePersonLinksJson,
} from "@/lib/mobile-api/portals";

export const dynamic = "force-dynamic";

/** Notes for one portal. Query: ?q= (search over text + tags). */
export async function GET(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    await requireMobileAuth();
    const q = new URL(req.url).searchParams.get("q");
    const result = await listNotepadForMobile(Number(params.id), q);
    return mobileJson(result);
  } catch (err) {
    return mobileError(err);
  }
}

/** Quick-capture a note. The phone's outbox replays with the same key. */
export async function POST(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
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
    const input = parseCreateNotepad(body);
    const portalId = Number(params.id);
    const personLinksJson = await preparePersonLinksJson(portalId, input.tags);

    const result = withIdempotency({
      key,
      endpoint: `POST /api/m/portals/${portalId}/notepad`,
      userId: user.id,
      body: input,
      execute: (tx) => createNotepadComposite(tx, portalId, input, personLinksJson),
    });

    return mobileJson(result.payload, result.status, {
      ...(result.replayed ? { "Idempotency-Replayed": "true" } : {}),
    });
  } catch (err) {
    return mobileError(err);
  }
}
