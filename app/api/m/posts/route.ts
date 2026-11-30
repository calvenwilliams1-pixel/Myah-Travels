import { NextRequest } from "next/server";
import {
  MobileApiError,
  withIdempotency,
} from "@/lib/mobile-api";
import {
  checkJsonContentType,
  checkOrigin,
  mobileError,
  mobileJson,
  requireIdempotencyKey,
  requireMobileAuth,
} from "@/lib/mobile-api/http";
import {
  createPostComposite,
  listPostsForMobile,
  parseCreatePost,
} from "@/lib/mobile-api/posts";
import {
  prepareBlankPostContent,
  prepareTemplatePostContent,
} from "@/lib/mobile-api/templates";

export const dynamic = "force-dynamic";

/** Posts list for the phone. Read-only: mobile auth only.
 *  Query: ?status=draft|published&q=&cursor=&limit= */
export async function GET(req: NextRequest) {
  try {
    await requireMobileAuth();
    const url = new URL(req.url);
    const limitRaw = parseInt(url.searchParams.get("limit") || "30", 10);
    const result = await listPostsForMobile({
      status: url.searchParams.get("status"),
      q: url.searchParams.get("q"),
      cursor: url.searchParams.get("cursor"),
      limit: isNaN(limitRaw) ? 30 : limitRaw,
    });
    return mobileJson(result);
  } catch (err) {
    return mobileError(err);
  }
}

/** Create a draft post (title-first from the phone). */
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
    const input = parseCreatePost(body);
    // Starting from a template: build the starting blocks before
    // the transaction (template load is async).
    const preparedContent = input.blank
      ? prepareBlankPostContent(input.title)
      : input.templateId
        ? await prepareTemplatePostContent(input.templateId, input.title)
        : undefined;

    const result = withIdempotency({
      key,
      endpoint: "POST /api/m/posts",
      userId: user.id,
      body: input,
      execute: (tx) => createPostComposite(tx, input, preparedContent),
    });

    return mobileJson(result.payload, result.status, {
      ...(result.replayed ? { "Idempotency-Replayed": "true" } : {}),
    });
  } catch (err) {
    return mobileError(err);
  }
}
