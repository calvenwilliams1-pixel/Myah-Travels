// @vitest-environment node
// Start-a-trip conversion (parity pass, 2026-12-01). Runs against
// the clone's real site.db; every fixture row is hard-deleted
// after (children first — real FKs have no cascade).

import { describe, it, expect, afterAll } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  clients,
  people,
  personTripHistory,
  portalMembers,
  portals,
} from "@/drizzle/schema";
import { StartTripError, startTripFromInquiry } from "./start-trip";

const uniq = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const cleanup: { portalId?: number; personId?: number; inquiryId?: number } = {};

afterAll(async () => {
  if (cleanup.personId) {
    db.delete(personTripHistory).where(eq(personTripHistory.personId, cleanup.personId)).run();
  }
  if (cleanup.portalId) {
    db.delete(portalMembers).where(eq(portalMembers.portalId, cleanup.portalId)).run();
    db.delete(portals).where(eq(portals.id, cleanup.portalId)).run();
  }
  if (cleanup.personId) {
    db.delete(people).where(eq(people.id, cleanup.personId)).run();
  }
  if (cleanup.inquiryId) {
    db.delete(clients).where(eq(clients.id, cleanup.inquiryId)).run();
  }
});

describe("startTripFromInquiry", () => {
  it("creates the trip, invites the inquirer, links and books", async () => {
    const email = `parity-${uniq()}@example.com`;
    const [inquiry] = await db
      .insert(clients)
      .values({
        fullName: "Parity Tester",
        email,
        destination: "Kyoto",
        status: "contacted",
      })
      .returning();
    cleanup.inquiryId = inquiry.id;

    const trip = await startTripFromInquiry(inquiry.id, 2);
    cleanup.portalId = trip.portalId;
    expect(trip.alreadyStarted).toBe(false);
    expect(trip.slug).toContain("kyoto");

    const [portal] = await db.select().from(portals).where(eq(portals.id, trip.portalId));
    expect(portal.name).toBe("Kyoto trip");

    const members = await db
      .select()
      .from(portalMembers)
      .where(eq(portalMembers.portalId, trip.portalId));
    expect(members).toHaveLength(1);
    expect(members[0].email).toBe(email);

    const [person] = await db.select().from(people).where(eq(people.email, email));
    cleanup.personId = person.id;
    expect(person.inquiryId).toBe(inquiry.id);

    const [after] = await db.select().from(clients).where(eq(clients.id, inquiry.id));
    expect(after.status).toBe("booked");

    // Second call hands back the same trip, no duplicate portal.
    const again = await startTripFromInquiry(inquiry.id, 2);
    expect(again.portalId).toBe(trip.portalId);
    expect(again.alreadyStarted).toBe(true);
  });

  it("refuses an inquiry with no email", async () => {
    const [inquiry] = await db
      .insert(clients)
      .values({ fullName: "No Email", status: "new" })
      .returning();
    try {
      await expect(startTripFromInquiry(inquiry.id, 2)).rejects.toBeInstanceOf(
        StartTripError
      );
    } finally {
      db.delete(clients).where(eq(clients.id, inquiry.id)).run();
    }
  });
});
