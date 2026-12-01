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
  deleteTemplateComposite,
  parseTemplateWrite,
  updateTemplateComposite,
} from "@/lib/mobile-api/templates";

export const dynamic = "force-dynamic";

/**
 * Template Manager writes for one template (parity slice B). The
 * [id] segment is the template slug. PATCH edits name/description/
 * theme/arrangement; DELETE removes a custom template or resets a
 * built-in starter to its original (same semantics as the desktop
 * Template Manager's deleteTemplateAction).
 */
export async function PATCH(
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
    const input = parseTemplateWrite(body);
    const slug = params.id;

    const result = withIdempotency({
      key,
      endpoint: `PATCH /api/m/templates/${slug}`,
      userId: user.id,
      body: input,
      execute: (tx) => updateTemplateComposite(tx, slug, input),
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
    const slug = params.id;

    const result = withIdempotency({
      key,
      endpoint: `DELETE /api/m/templates/${slug}`,
      userId: user.id,
      body: {},
      execute: (tx) => deleteTemplateComposite(tx, slug),
    });

    return mobileJson(result.payload, result.status, {
      ...(result.replayed ? { "Idempotency-Replayed": "true" } : {}),
    });
  } catch (err) {
    return mobileError(err);
  }
}
