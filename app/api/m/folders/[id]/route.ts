import { NextRequest } from "next/server";
import { MobileApiError } from "@/lib/mobile-api";
import { withIdempotencyAsync } from "@/lib/mobile-api/people";
import {
  deleteFolderForMobile,
  parseUpdateFolder,
  updateFolderForMobile,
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
 * One photo folder: rename / move, delete. Deleting never deletes
 * photos — they fall back to unfiled (desktop semantics).
 */

function folderId(params: { id: string }): number {
  const id = Number(params.id);
  if (!Number.isInteger(id) || id <= 0) {
    throw new MobileApiError(404, "folder_not_found", "That folder is gone.");
  }
  return id;
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    checkJsonContentType(req);
    checkOrigin(req);
    const user = await requireMobileAuth();
    const key = requireIdempotencyKey(req);
    const id = folderId(params);

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      throw new MobileApiError(400, "bad_request", "Something went wrong. Please try again.");
    }
    const input = parseUpdateFolder(body);

    const result = await withIdempotencyAsync({
      key,
      endpoint: `PATCH /api/m/folders/${id}`,
      userId: user.id,
      body: input,
      execute: () => updateFolderForMobile(id, input),
    });

    return mobileJson(result.payload, result.status, {
      ...(result.replayed ? { "Idempotency-Replayed": "true" } : {}),
    });
  } catch (err) {
    return mobileError(err);
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    checkOrigin(req);
    const user = await requireMobileAuth();
    const key = requireIdempotencyKey(req);
    const id = folderId(params);

    const result = await withIdempotencyAsync({
      key,
      endpoint: `DELETE /api/m/folders/${id}`,
      userId: user.id,
      body: {},
      execute: () => deleteFolderForMobile(id),
    });

    return mobileJson(result.payload, result.status, {
      ...(result.replayed ? { "Idempotency-Replayed": "true" } : {}),
    });
  } catch (err) {
    return mobileError(err);
  }
}
