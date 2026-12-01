import { mobileError, mobileJson, requireMobileAuth } from "@/lib/mobile-api/http";
import { listPhotoTagCounts } from "@/lib/mobile-api/media";

export const dynamic = "force-dynamic";

/**
 * Hashtags in use across the visible photo library, with counts,
 * most-used first: { tags: [{ tag, count }] }. Hidden photos are
 * excluded. Read-only, so mobile auth only (same as the list
 * route). Powers the /m/photos Tags filter sheet and the
 * detail-sheet suggestions.
 */
export async function GET() {
  try {
    await requireMobileAuth();
    const tags = await listPhotoTagCounts();
    return mobileJson({ tags });
  } catch (err) {
    return mobileError(err);
  }
}
