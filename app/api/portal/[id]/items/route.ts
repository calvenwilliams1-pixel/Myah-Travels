import { NextRequest, NextResponse } from "next/server";
import { AuthError, requireAuth } from "@/lib/auth";
import { getPortalItemsWithContent, attachLibraryItemToPortal, addPortalSpecificItem } from "@/lib/portal-items";
import { AttachLibraryItemSchema, AddPortalSpecificItemSchema } from "@/lib/validation/portal";
import { FilePathValidationError } from "@/lib/media/validate-file-path";

export async function GET(req: NextRequest, { params }: { params: { id: string } }) { try {
  const user = await requireAuth();

  const portalId = Number(params.id);
  if (!portalId) return NextResponse.json({ error: "Invalid portal ID" }, { status: 400 });

  const items = await getPortalItemsWithContent(portalId);

  return NextResponse.json({ items });
 } catch (e) { if (e instanceof AuthError) { return NextResponse.json({ error: e.message }, { status: e.status }); } throw e; } }

export async function POST(req: NextRequest, { params }: { params: { id: string } }) { try {
  const user = await requireAuth();

  const portalId = Number(params.id);
  if (!portalId) return NextResponse.json({ error: "Invalid portal ID" }, { status: 400 });

  const body = await req.json();

  // Check if attaching from library or portal-specific
  if (body.contentLibraryId) {
    const parsed = AttachLibraryItemSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.errors }, { status: 400 });
    }
    const item = await attachLibraryItemToPortal(portalId, parsed.data.contentLibraryId);
    return NextResponse.json({ success: true, itemId: item[0].id });
  }

  const parsed = AddPortalSpecificItemSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.errors }, { status: 400 });
  }
  const item = await addPortalSpecificItem(portalId, parsed.data);
  return NextResponse.json({ success: true, itemId: item[0].id });
 } catch (e) { if (e instanceof AuthError) { return NextResponse.json({ error: e.message }, { status: e.status }); } if (e instanceof FilePathValidationError) { return NextResponse.json({ error: e.message }, { status: e.status }); } throw e; } }
