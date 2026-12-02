import { NextRequest, NextResponse } from "next/server";
import { AuthError, requireAuth } from "@/lib/auth";
import { db } from "@/lib/db";
import { portalItems } from "@/drizzle/schema";
import { and, eq } from "drizzle-orm";
import { getItineraryById } from "@/lib/itineraries";
import { getPortalById } from "@/lib/portal";
import {
  ensureItineraryViewAttached,
  ItineraryViewNotFoundError,
} from "@/lib/portal-items/itinerary-views";

const VALID_VIEW_TYPES = ["full", "glance", "today"] as const;
type ViewType = (typeof VALID_VIEW_TYPES)[number];

const SOURCE_TYPE_MAP: Record<ViewType, string> = {
  full: "itinerary",
  glance: "itinerary_glance",
  today: "itinerary_today",
};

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

  const sourceType = SOURCE_TYPE_MAP[viewType as ViewType];

  // Block duplicate: same (portalId, itineraryId, sourceType) → 409.
  // Check-and-insert run in one synchronous transaction
  // (pass1-itinerary R5): the old await-select-then-insert let two
  // concurrent attaches both pass the check and both insert,
  // creating the duplicate rows that then defeated toggle-off.
  // Migration 0049's unique index is the backstop — a constraint
  // error here is the same 409, never a 500.
  let insertedId: number;
  try {
    insertedId = db.transaction(
      (tx) => {
        const existing = tx
          .select({ id: portalItems.id })
          .from(portalItems)
          .where(
            and(
              eq(portalItems.portalId, portalIdNum),
              eq(portalItems.itineraryId, itineraryId),
              eq(portalItems.sourceType, sourceType)
            )
          )
          .all();
        if (existing.length > 0) return -1;
        const items = tx
          .select({ position: portalItems.position })
          .from(portalItems)
          .where(eq(portalItems.portalId, portalIdNum))
          .all();
        const nextPosition =
          items.length > 0
            ? Math.max(...items.map((i) => i.position ?? 0)) + 1
            : 0;
        const row = tx
          .insert(portalItems)
          .values({
            portalId: portalIdNum,
            sourceType,
            itineraryId,
            position: nextPosition,
          })
          .returning()
          .get();
        return row.id;
      },
      { behavior: "immediate" }
    );
  } catch (e) {
    if (e instanceof Error && /UNIQUE constraint/i.test(e.message)) {
      return NextResponse.json(
        { error: `This itinerary is already attached as "${viewType}"` },
        { status: 409 }
      );
    }
    throw e;
  }

  if (insertedId === -1) {
    return NextResponse.json(
      { error: `This itinerary is already attached as "${viewType}"` },
      { status: 409 }
    );
  }

  // Default ON (parity fix slice C): attaching the full itinerary
  // also attaches At a Glance + Day by Day. Myah can turn either
  // off per portal from the toggles on desktop or phone.
  if (viewType === "full") {
    await ensureItineraryViewAttached(portalIdNum, itineraryId, "glance");
    await ensureItineraryViewAttached(portalIdNum, itineraryId, "today");
  }

  return NextResponse.json({ success: true, portalItemId: insertedId });
 } catch (e) { if (e instanceof ItineraryViewNotFoundError) { return NextResponse.json({ error: e.message }, { status: 404 }); } if (e instanceof AuthError) { return NextResponse.json({ error: e.message }, { status: e.status }); } throw e; } }
