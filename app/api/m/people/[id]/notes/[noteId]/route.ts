import { NextRequest } from "next/server";
import { MobileApiError } from "@/lib/mobile-api";
import {
  checkJsonContentType,
  checkOrigin,
  mobileError,
  mobileJson,
  requireIdempotencyKey,
  requireMobileAuth,
} from "@/lib/mobile-api/http";
import { withIdempotencyAsync } from "@/lib/mobile-api/people";
import {
  deletePersonNoteForMobile,
  parseUpdateNote,
  updatePersonNoteForMobile,
} from "@/lib/mobile-api/clients";

export const dynamic = "force-dynamic";

function parseIds(params: { id: string; noteId: string }): { personId: number; noteId: number } {
  const personId = Number(params.id);
  const noteId = Number(params.noteId);
  if (!Number.isInteger(personId) || personId <= 0 || !Number.isInteger(noteId) || noteId <= 0) {
    throw new MobileApiError(404, "not_found", "Note not found.");
  }
  return { personId, noteId };
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: { id: string; noteId: string } }
) {
  try {
    checkJsonContentType(req);
    checkOrigin(req);
    const user = await requireMobileAuth();
    const key = requireIdempotencyKey(req);
    const { personId, noteId } = parseIds(params);

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      throw new MobileApiError(400, "bad_request", "Something went wrong. Please try again.");
    }
    const input = parseUpdateNote(body);

    const result = await withIdempotencyAsync({
      key,
      endpoint: `PATCH /api/m/people/${personId}/notes/${noteId}`,
      userId: user.id,
      body: input,
      execute: () => updatePersonNoteForMobile(personId, noteId, input),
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
  { params }: { params: { id: string; noteId: string } }
) {
  try {
    checkOrigin(req);
    const user = await requireMobileAuth();
    const key = requireIdempotencyKey(req);
    const { personId, noteId } = parseIds(params);

    const result = await withIdempotencyAsync({
      key,
      endpoint: `DELETE /api/m/people/${personId}/notes/${noteId}`,
      userId: user.id,
      body: null,
      execute: () => deletePersonNoteForMobile(personId, noteId),
    });

    return mobileJson(result.payload, result.status, {
      ...(result.replayed ? { "Idempotency-Replayed": "true" } : {}),
    });
  } catch (err) {
    return mobileError(err);
  }
}
