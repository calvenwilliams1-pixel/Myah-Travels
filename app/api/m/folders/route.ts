import { NextRequest } from "next/server";
import { MobileApiError } from "@/lib/mobile-api";
import { withIdempotencyAsync } from "@/lib/mobile-api/people";
import {
  createFolderForMobile,
  listFoldersForMobile,
  parseCreateFolder,
} from "@/lib/mobile-api/folders";
import {
  checkJsonContentType,
  checkOrigin,
  mobileError,
  mobileJson,
  requireIdempotencyKey,
  requireMobileAuth,
} from "@/lib/mobile-api/http";

export const dynamic = "force-dynamic";

/**
 * Photo folders for the phone (parity fix slice F). Same folders
 * table as the desktop Media page — one organization system.
 * Counts are scoped to the saved-photo library.
 */

export async function GET() {
  try {
    await requireMobileAuth();
    return mobileJson(await listFoldersForMobile());
  } catch (err) {
    return mobileError(err);
  }
}

/** Create a folder (top level, or inside another folder). */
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
    const input = parseCreateFolder(body);

    const result = await withIdempotencyAsync({
      key,
      endpoint: "POST /api/m/folders",
      userId: user.id,
      body: input,
      execute: () => createFolderForMobile(input),
    });

    return mobileJson(result.payload, result.status, {
      ...(result.replayed ? { "Idempotency-Replayed": "true" } : {}),
    });
  } catch (err) {
    return mobileError(err);
  }
}
