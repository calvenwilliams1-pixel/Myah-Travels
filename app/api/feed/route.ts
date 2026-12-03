import { NextRequest, NextResponse } from "next/server";
import { getFeedItems, normalizeFeedLimit, normalizeFeedOffset } from "@/lib/feed";

function parseTags(raw: string | null): string[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter((s) => /^[a-z0-9-]+$/.test(s))
    .slice(0, 10);
}

export async function GET(request: NextRequest) {
  const searchParams = request.nextUrl.searchParams;
  const type = searchParams.get("type") || "all";
  const sort = searchParams.get("sort") || "newest";
  // Clamp pagination (pass4-uploads R7): absent/NaN/non-positive limit
  // falls back to this route's default page size (50), capped at 100;
  // NaN/negative offset is 0. getFeedItems re-clamps as a backstop.
  const limit = normalizeFeedLimit(parseInt(searchParams.get("limit") || "50", 10), 50);
  const offset = normalizeFeedOffset(parseInt(searchParams.get("offset") || "0", 10));
  const tagSlugs = parseTags(searchParams.get("tags"));

  try {
    const items = await getFeedItems(type, sort, limit, offset, tagSlugs);
    return NextResponse.json({ items });
  } catch (err) {
    console.error("Feed API error:", err);
    return NextResponse.json({ error: "Failed to fetch feed" }, { status: 500 });
  }
}
