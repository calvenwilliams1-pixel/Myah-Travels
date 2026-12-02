import { NextRequest, NextResponse } from "next/server";
import { AuthError, requireAuth } from "@/lib/auth";
import { getItineraryById } from "@/lib/itineraries";
import { getPortalById } from "@/lib/portal";
import {
  ensureItineraryViewAttached,
  ItineraryViewNotFoundError,
  type ItineraryViewType,
} from "@/lib/portal-items/itinerary-views";

const VALID_VIEW_TYPES = ["full", "glance", "today"] as const;
type ViewType = (typeof VALID_VIEW_TYPES)[number];

/**
 * Attach-or-unhide one view, resolving a lost race against
 * migration 0049's unique index to the same idempotent outcome:
 * if the insert hits the index, the row now exists, so re-running
 * the ensure re-reads it and applies the visibility rule (unhide
 * if hidden) instead of erroring (pass2 R5).
 */
async function ensureViewIdempotent(
  portalId: number,
  itineraryId: number,
  viewType: ItineraryViewType
): Promise<{ itemId: number; created: boolean }> {
  try {
    return await ensureItineraryViewAttached(portalId, itineraryId, viewType);
  } catch (e) {
    if (e instanceof Error && /UNIQUE constraint/i.test(e.message)) {
      return ensureItineraryViewAttached(portalId, itineraryId, viewType);
    }
    throw e;
  }
}

export async function POST(req: NextRequest, { params }: { params: { id: string } }) { try {
  await requireAuth();
  const itineraryId = Number(params.id);
  if (!itineraryId) return NextResponse.json({ error: "Invalid ID" }, { status: 400 });

  const itinerary = await getItineraryById(itineraryId);
  if (!itinerary) return NextResponse.json({ error: "Itinerary not found" }, { status: 404 });

  const body = await req.json();
  const { portalId, viewType = "full" } = body;
  const portalIdNum = Number(portalId);
  if (!Number.isInteger(portalIdNum) || portalIdNum <= 0) {
    return NextResponse.json({ error: "portalId required" }, { status: 400 });
  }
  if (!VALID_VIEW_TYPES.includes(viewType)) {
    return NextResponse.json(
      { error: `viewType must be one of: ${VALID_VIEW_TYPES.join(", ")}` },
      { status: 400 }
    );
  }

  // Portal-ownership guard (bug-hunt pass1-itinerary R1+R2):
  // mirror /m — the portal must exist and the itinerary must
  // belong to it. Cross-portal or bogus ids are a plain 404 and
  // nothing is written (a bogus portalId used to 500 on the FK).
  const portal = await getPortalById(portalIdNum);
  if (!portal || portal.deletedAt) {
    return NextResponse.json({ error: "Portal not found" }, { status: 404 });
  }
  if (itinerary.portalId !== portalIdNum) {
    return NextResponse.json({ error: "Itinerary not found" }, { status: 404 });
  }

  // Idempotent attach (pass2 R5): this used to 409 whenever a row
  // already existed for (portal, itinerary, viewType) — so a
  // double-click/retry errored on a state that was already correct,
  // and a wall-hidden full row was a dead end (the page shows
  // Attach when the row is hidden, the click 409'd, and no route
  // could unhide the full view). Now: existing visible row → 200
  // no-op; existing hidden row → unhidden, 200; missing row →
  // inserted. ensureItineraryViewAttached does the check-and-insert
  // in one synchronous transaction (pass1-itinerary R5) with
  // migration 0049's unique index as backstop, so concurrent
  // attaches still create exactly one row — both callers get 200
  // with that row's id.
  const { itemId, created } = await ensureViewIdempotent(
    portalIdNum,
    itineraryId,
    viewType as ViewType
  );

  // Default ON (parity fix slice C): a FRESH full attach also
  // attaches At a Glance + Day by Day. Myah can turn either off per
  // portal from the toggles on desktop or phone. A re-attach
  // (created=false) deliberately does not re-ensure them: clicking
  // Attach means "show the full view", not "reset the derived-view
  // toggles" — a glance/today turned off stays off.
  if (viewType === "full" && created) {
    await ensureViewIdempotent(portalIdNum, itineraryId, "glance");
    await ensureViewIdempotent(portalIdNum, itineraryId, "today");
  }

  return NextResponse.json({ success: true, portalItemId: itemId });
 } catch (e) { if (e instanceof ItineraryViewNotFoundError) { return NextResponse.json({ error: e.message }, { status: 404 }); } if (e instanceof AuthError) { return NextResponse.json({ error: e.message }, { status: e.status }); } throw e; } }
