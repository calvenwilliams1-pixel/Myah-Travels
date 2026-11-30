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
import { parseSaveAsTemplate, saveAsTemplateComposite } from "@/lib/mobile-api/templates";

export const dynamic = "force-dynamic";

/**
 * Save this post's block arrangement as a new template (desktop
 * "Save as template" parity). The post is pointed at the new type;
 * the response carries the new revision for the editor to adopt.
 */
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
    const input = parseSaveAsTemplate(body);
    const postId = Number(params.id);

    const result = withIdempotency({
      key,
      endpoint: `POST /api/m/posts/${postId}/save-as-template`,
      userId: user.id,
      body: input,
      execute: (tx) => saveAsTemplateComposite(tx, postId, input),
    });

    return mobileJson(result.payload, result.status, {
      ...(result.replayed ? { "Idempotency-Replayed": "true" } : {}),
    });
  } catch (err) {
    return mobileError(err);
  }
}
