import { NextRequest, NextResponse } from "next/server";
import { AuthError, requireAuth } from "@/lib/auth";
import { removePortalItem } from "@/lib/portal-items";
import { MobileApiError, withIdempotency } from "@/lib/mobile-api";
import { parsePatchItem, patchItemComposite } from "@/lib/mobile-api/portals";
import { portalApiError, requireDesktopIdempotencyKey } from "@/lib/portal/api-errors";

export const dynamic = "force-dynamic";

export async function DELETE(req: NextRequest, { params }: { params: { id: string; itemId: string } }) { try {
  const user = await requireAuth();

  const itemId = Number(params.itemId);
  if (!itemId) return NextResponse.json({ error: "Invalid item ID" }, { status: 400 });

  await removePortalItem(itemId);

  return NextResponse.json({ success: true });
 } catch (e) { if (e instanceof AuthError) { return NextResponse.json({ error: e.message }, { status: e.status }); } throw e; } }

/**
 * Edit a wall item (parity pass, 2026-12-01): the same composite the
 * phone uses — visibility, card/full display mode (with the canBeFull
 * guard), and title/description for portal-specific items.
 */
export async function PATCH(
  req: NextRequest,
  { params }: { params: { id: string; itemId: string } }
) {
  try {
    const user = await requireAuth();
    const key = requireDesktopIdempotencyKey(req);

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      throw new MobileApiError(400, "bad_request", "Something went wrong. Please try again.");
    }
    const input = parsePatchItem(body);
    const portalId = Number(params.id);
    const itemId = Number(params.itemId);

    const result = withIdempotency({
      key,
      endpoint: `PATCH /api/portal/${portalId}/items/${itemId}`,
      userId: Number(user.id),
      body: input,
      execute: (tx) => patchItemComposite(tx, portalId, itemId, input),
    });

    return NextResponse.json(result.payload, {
      status: result.status,
      headers: result.replayed ? { "Idempotency-Replayed": "true" } : undefined,
    });
  } catch (e) {
    return portalApiError(e);
  }
}
