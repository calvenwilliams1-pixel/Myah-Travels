import { NextRequest } from "next/server";
import { MobileApiError } from "@/lib/mobile-api";
import {
  mobileError,
  mobileJson,
  requireMobileAuth,
} from "@/lib/mobile-api/http";
import { listPostVersions } from "@/lib/posts/versions";

export const dynamic = "force-dynamic";

/** Earlier versions of a post, newest first (parity fix slice I). */
export async function GET(
  _req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    await requireMobileAuth();
    const versions = await listPostVersions(Number(params.id));
    if (versions === null) {
      throw new MobileApiError(404, "not_found", "That post is gone.");
    }
    return mobileJson({ versions });
  } catch (err) {
    return mobileError(err);
  }
}
