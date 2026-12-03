import { NextRequest, NextResponse } from "next/server";
import { AuthError, requireAuth } from "@/lib/auth";
import { getLibraryItems, addLibraryItem, getLibraryUsageCounts } from "@/lib/content-library";
import { AddLibraryItemSchema } from "@/lib/validation/portal";
import { FilePathValidationError } from "@/lib/media/validate-file-path";

export async function GET(req: NextRequest) { try {
  const user = await requireAuth();

  const url = new URL(req.url);
  const category = url.searchParams.get("category") || undefined;
  const search = url.searchParams.get("search") || undefined;

  const items = await getLibraryItems({ category, search });

  // Usage counts (parity pass, 2026-12-01): "On N trips" on the
  // desktop list + delete-with-count warning + trip-picker state.
  const usage = await getLibraryUsageCounts(items.map((i) => i.id));
  const withUsage = items.map((item) => ({
    ...item,
    usageCount: usage.get(item.id)?.count ?? 0,
    portalIds: usage.get(item.id)?.portalIds ?? [],
  }));

  return NextResponse.json({ items: withUsage });
 } catch (e) { if (e instanceof AuthError) { return NextResponse.json({ error: e.message }, { status: e.status }); } throw e; } }

export async function POST(req: NextRequest) { try {
  const user = await requireAuth();

  const body = await req.json();
  const parsed = AddLibraryItemSchema.safeParse(body);

  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.errors }, { status: 400 });
  }

  const item = await addLibraryItem(parsed.data);

  return NextResponse.json({ success: true, item: item[0] });
 } catch (e) { if (e instanceof AuthError) { return NextResponse.json({ error: e.message }, { status: e.status }); } if (e instanceof FilePathValidationError) { return NextResponse.json({ error: e.message }, { status: e.status }); } throw e; } }
