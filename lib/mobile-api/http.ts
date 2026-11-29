import { NextRequest, NextResponse } from "next/server";
import { AuthError, requireAuth } from "@/lib/auth";
import { MobileApiError } from "./index";

/**
 * HTTP guards for /api/m/*. These routes are reachable from the
 * public internet through the Funnel, so they never redirect (a
 * fetch following a 302 to the login page gets HTML with a 200 and
 * looks like success) — failures are always JSON.
 */

export function mobileJson(payload: unknown, status = 200, extraHeaders?: Record<string, string>) {
  return NextResponse.json(payload, {
    status,
    headers: { "Cache-Control": "no-store", ...extraHeaders },
  });
}

export function mobileError(err: unknown) {
  if (err instanceof MobileApiError) {
    return mobileJson(
      {
        error: {
          code: err.code,
          message: err.message,
          ...(err.fields ? { fields: err.fields } : {}),
        },
      },
      err.status
    );
  }
  console.error("[api/m] unexpected error", err);
  return mobileJson(
    { error: { code: "server_error", message: "Something went wrong. Please try again." } },
    500
  );
}

export function checkJsonContentType(req: NextRequest): void {
  const ct = req.headers.get("content-type") ?? "";
  if (!ct.toLowerCase().startsWith("application/json")) {
    throw new MobileApiError(415, "unsupported_media_type", "Something went wrong. Please try again.");
  }
}

/**
 * Origin check on mutations. SameSite=strict already blocks
 * cross-site POSTs; this closes the same-site-different-origin gap
 * and stays correct if the cookie is ever flipped to lax.
 */
export function checkOrigin(req: NextRequest): void {
  const origin = req.headers.get("origin");
  const siteUrl = process.env.SITE_URL ?? "";
  let expected: string | null = null;
  try {
    expected = new URL(siteUrl).origin;
  } catch {
    expected = null;
  }
  if (!origin || !expected || origin !== expected) {
    throw new MobileApiError(403, "forbidden", "Something went wrong. Please try again.");
  }
  const secFetchSite = req.headers.get("sec-fetch-site");
  if (secFetchSite && secFetchSite !== "same-origin") {
    throw new MobileApiError(403, "forbidden", "Something went wrong. Please try again.");
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function requireIdempotencyKey(req: NextRequest): string {
  const key = req.headers.get("idempotency-key");
  if (!key || !UUID_RE.test(key)) {
    throw new MobileApiError(
      400,
      "idempotency_key_required",
      "Something went wrong. Please try again."
    );
  }
  return key;
}

export async function requireMobileAuth(): Promise<{ id: number; username: string }> {
  try {
    const user = await requireAuth();
    return { id: Number(user.id), username: user.username };
  } catch (err) {
    if (err instanceof AuthError) {
      if (err.status === 401) {
        throw new MobileApiError(
          401,
          "session_expired",
          "Your session timed out. Sign in to finish saving."
        );
      }
      throw new MobileApiError(
        403,
        "forbidden",
        "Finish setting up your account first."
      );
    }
    throw err;
  }
}
