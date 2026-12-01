import { NextResponse } from "next/server";
import { AuthError } from "@/lib/auth";
import { MobileApiError } from "@/lib/mobile-api";

/**
 * Desktop /api/portal routes that wrap the shared mobile composites
 * (parity pass, 2026-12-01): translate the composites' MobileApiError
 * into the desktop routes' { error } JSON shape so the admin UI reads
 * one error format. AuthError keeps its own status; anything else
 * rethrows (Next answers 500), matching the older desktop routes.
 */
export function portalApiError(e: unknown): NextResponse {
  if (e instanceof AuthError) {
    return NextResponse.json({ error: e.message }, { status: e.status });
  }
  if (e instanceof MobileApiError) {
    return NextResponse.json(
      {
        error: e.message,
        code: e.code,
        ...(e.fields ? { fields: e.fields } : {}),
      },
      { status: e.status }
    );
  }
  throw e;
}

/** The desktop notices/documents writes carry an Idempotency-Key per
 * form session, same as the phone — a double-click replays instead of
 * duplicating (and never double-emails travellers). */
export function requireDesktopIdempotencyKey(req: Request): string {
  const key = req.headers.get("idempotency-key");
  if (!key) {
    throw new MobileApiError(
      400,
      "missing_idempotency_key",
      "Something went wrong. Please try again."
    );
  }
  return key;
}
