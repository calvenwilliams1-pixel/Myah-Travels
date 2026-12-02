import { NextRequest } from "next/server";
import { mobileError, mobileJson, requireMobileAuth } from "@/lib/mobile-api/http";
import { listItineraryPhotos, listLogoCandidates } from "@/lib/media";
import { normaliseTagName } from "@/lib/content";

export const dynamic = "force-dynamic";

/**
 * Saved-photo library for the phone picker. Read-only, so mobile
 * auth only (no origin check / idempotency key). Same listing as
 * the desktop GET /api/media?scope=itinerary: category chips,
 * caption search, keyset pagination on id DESC.
 * Query: ?category=&q=&limit=24&cursor=&property=
 */
export async function GET(req: NextRequest) {
  try {
    await requireMobileAuth();
    const url = new URL(req.url);
    // The logo picker (?logo=1): brand/ + general/ + library
    // images that are safe to make public, brand first.
    if (url.searchParams.get("logo") === "1") {
      const items = await listLogoCandidates();
      return mobileJson({ items, total: items.length });
    }
    const limitRaw = parseInt(url.searchParams.get("limit") || "24", 10);
    const cursorRaw = url.searchParams.get("cursor");
    const cursor = cursorRaw ? parseInt(cursorRaw, 10) : null;
    const tagRaw = url.searchParams.get("tag");
    // Folder filing filter (parity fix slice F): a folder id, or
    // "unfiled". Anything else reads as no filter.
    const folderRaw = url.searchParams.get("folderId");
    const folderId =
      folderRaw === "unfiled"
        ? ("unfiled" as const)
        : folderRaw !== null && /^\d+$/.test(folderRaw)
          ? parseInt(folderRaw, 10)
          : null;
    const result = await listItineraryPhotos({
      category: url.searchParams.get("category"),
      folderId,
      q: url.searchParams.get("q"),
      // Exact hashtag filter; normalized with the shared tag
      // normalizer so ?tag=%23Japan and ?tag=japan agree.
      tag: tagRaw === null ? null : normaliseTagName(tagRaw),
      limit: isNaN(limitRaw) ? 24 : limitRaw,
      cursor: cursor !== null && !isNaN(cursor) ? cursor : null,
      property: url.searchParams.get("property"),
      // The welcome picker (?welcome=1) only offers photos that
      // are safe to make public — never client-trip photos.
      excludeReferenced: url.searchParams.get("welcome") === "1",
      // The Photos screen's Hidden view (?hidden=1). Pickers never
      // send this; the default listing is unchanged.
      hiddenOnly: url.searchParams.get("hidden") === "1",
    });
    return mobileJson(result);
  } catch (err) {
    return mobileError(err);
  }
}
