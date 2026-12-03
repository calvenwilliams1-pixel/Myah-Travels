import { describe, it, expect, afterAll } from "vitest";
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { activityLog, itineraries, portalItems, portalMagicLinks, portalMembers, portals } from "@/drizzle/schema";
import { getSectionsForItinerary } from "@/lib/itineraries";
import { getPortalMembers } from "@/lib/portal";
import { MobileApiError } from "./index";
import { createTripComposite, parseCreateTrip } from "./trips";

const createdPortalIds: number[] = [];
const createdItineraryIds: number[] = [];

afterAll(async () => {
  for (const id of createdPortalIds) {
    await db.delete(portalItems).where(eq(portalItems.portalId, id));
  }
  for (const id of createdItineraryIds) {
    await db.delete(itineraries).where(eq(itineraries.id, id));
  }
  for (const id of createdPortalIds) {
    await db.delete(portalMagicLinks).where(eq(portalMagicLinks.portalId, id));
    await db.delete(portalMembers).where(eq(portalMembers.portalId, id));
    await db.delete(portals).where(eq(portals.id, id));
  }
});

describe("createTripComposite", () => {
  it("creates portal + itinerary + first section + traveller", async () => {
    const name = `Trip test ${Date.now()}-${Math.random()}`;
    const res = await createTripComposite(
      parseCreateTrip({
        name,
        departureDate: "2027-05-01",
        returnDate: "2027-05-08",
        travellerName: "Maria",
        travellerEmail: "trip-test@example.com",
      })
    );
    expect(res.status).toBe(201);
    const payload = res.payload as {
      portal: { id: number; slug: string };
      itineraryId: number;
      memberId: number;
    };
    createdPortalIds.push(payload.portal.id);
    createdItineraryIds.push(payload.itineraryId);
    expect(payload.portal.slug.length).toBeGreaterThan(0);
    expect(payload.memberId).toBeGreaterThan(0);

    const sections = await getSectionsForItinerary(payload.itineraryId);
    expect(sections).toHaveLength(1);
    expect(sections[0].startDate).toBe("2027-05-01");
    const members = await getPortalMembers(payload.portal.id);
    expect(members.map((m) => m.email)).toContain("trip-test@example.com");

    // Auto-attach (slice D): a phone-created trip is on the
    // client wall immediately — full card + glance + today,
    // all visible, on its own portal.
    const wallRows = await db
      .select()
      .from(portalItems)
      .where(eq(portalItems.itineraryId, payload.itineraryId));
    expect(wallRows.map((r) => r.sourceType).sort()).toEqual([
      "itinerary",
      "itinerary_glance",
      "itinerary_today",
    ]);
    expect(wallRows.every((r) => r.isVisible !== false)).toBe(true);
    expect(wallRows.every((r) => r.portalId === payload.portal.id)).toBe(true);
  });

  it("warns on a duplicate name, then creates when confirmed", async () => {
    const name = `Trip dupe ${Date.now()}-${Math.random()}`;
    const first = await createTripComposite(parseCreateTrip({ name }));
    const p1 = first.payload as { portal: { id: number }; itineraryId: number };
    createdPortalIds.push(p1.portal.id);
    createdItineraryIds.push(p1.itineraryId);

    await expect(createTripComposite(parseCreateTrip({ name }))).rejects.toThrow(
      MobileApiError
    );

    const second = await createTripComposite(
      parseCreateTrip({ name, confirmDuplicate: true })
    );
    const p2 = second.payload as { portal: { id: number; slug: string }; itineraryId: number };
    createdPortalIds.push(p2.portal.id);
    createdItineraryIds.push(p2.itineraryId);
    expect(p2.portal.id).not.toBe(p1.portal.id);
  });

  it("rejects end before start", () => {
    expect(() =>
      parseCreateTrip({ name: "X", departureDate: "2027-05-08", returnDate: "2027-05-01" })
    ).toThrow(MobileApiError);
  });
});

// ---------------------------------------------------------------------
// Activity logging (Risky fix #47): a phone-created trip logs the
// itinerary create (the auto first section stays silent).
// ---------------------------------------------------------------------

describe("trip activity logging (Risky fix #47)", () => {
  it("createTripComposite with an actor logs the itinerary create", async () => {
    const name = `Trip log test ${Date.now()}-${Math.random()}`;
    const res = await createTripComposite(
      parseCreateTrip({
        name,
        departureDate: "2027-05-01",
        returnDate: "2027-05-08",
        travellerName: "Maria",
        travellerEmail: "trip-log-test@example.com",
      }),
      { userId: 2, via: "m" }
    );
    const payload = res.payload as {
      portal: { id: number };
      itineraryId: number;
    };
    createdPortalIds.push(payload.portal.id);
    createdItineraryIds.push(payload.itineraryId);

    const rows = await db
      .select()
      .from(activityLog)
      .where(
        and(
          eq(activityLog.entityType, "itinerary"),
          eq(activityLog.entityId, payload.itineraryId)
        )
      );
    expect(rows).toHaveLength(1);
    expect(rows[0].actionType).toBe("create");
    expect(JSON.parse(rows[0].details ?? "{}")).toMatchObject({
      via: "m",
      label: name,
    });
    await db
      .delete(activityLog)
      .where(
        and(
          eq(activityLog.entityType, "itinerary"),
          eq(activityLog.entityId, payload.itineraryId)
        )
      );
  });
});
