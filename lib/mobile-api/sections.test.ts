import { describe, it, expect, afterAll } from "vitest";
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { activityLog, itineraries, portals } from "@/drizzle/schema";
import { createPortal } from "@/lib/portal";
import { createItinerary, createSection, getSectionsForItinerary } from "@/lib/itineraries";
import { MobileApiError } from "./index";
import {
  createSectionComposite,
  deleteSectionComposite,
  listSectionsForMobile,
  parseCreateSection,
  parsePatchSection,
  reorderSectionsComposite,
  updateSectionComposite,
} from "./sections";

const createdPortalIds: number[] = [];
const createdItineraryIds: number[] = [];

afterAll(async () => {
  for (const id of createdItineraryIds) {
    await db.delete(itineraries).where(eq(itineraries.id, id));
  }
  for (const id of createdPortalIds) {
    await db.delete(portals).where(eq(portals.id, id));
  }
});

async function makeTrip() {
  const [portal] = await createPortal({
    name: `Sections test ${Date.now()}-${Math.random()}`,
  });
  createdPortalIds.push(portal.id);
  const [itinerary] = await createItinerary(portal.id, "Sections test trip");
  createdItineraryIds.push(itinerary.id);
  return { portal, itinerary };
}

describe("sections composites (slice D)", () => {
  it("creates a section with city, dates, timezone and theme override", async () => {
    const { itinerary } = await makeTrip();
    const res = await createSectionComposite(
      itinerary.id,
      parseCreateSection({
        title: "Japan",
        baseCity: "Yokohama",
        startDate: "2027-03-04",
        endDate: "2027-03-08",
        timezone: "Asia/Tokyo",
        themePresetOverride: "Coastal",
      })
    );
    expect(res.status).toBe(201);
    const section = (res.payload as { section: { id: number; timezone: string; themePresetOverride: string } }).section;
    expect(section.timezone).toBe("Asia/Tokyo");
    expect(section.themePresetOverride).toBe("Coastal");

    const listed = await listSectionsForMobile(itinerary.id);
    expect(listed).toHaveLength(1);
    expect(listed[0].baseCity).toBe("Yokohama");
    expect(listed[0].dayCount).toBe(0);
  });

  it("bumps the itinerary revision on section writes (triggers)", async () => {
    const { itinerary } = await makeTrip();
    const before = (await db.select().from(itineraries).where(eq(itineraries.id, itinerary.id)))[0].revision;
    await createSectionComposite(itinerary.id, parseCreateSection({ title: "Leg 1" }));
    const after = (await db.select().from(itineraries).where(eq(itineraries.id, itinerary.id)))[0].revision;
    expect(after).toBeGreaterThan(before);
  });

  it("rejects bad dates, bad timezones and unknown palettes", () => {
    expect(() =>
      parseCreateSection({ title: "X", startDate: "2027-03-10", endDate: "2027-03-04" })
    ).toThrow(MobileApiError);
    expect(() => parseCreateSection({ title: "X", timezone: "Not/AZone" })).toThrow(MobileApiError);
    expect(() => parseCreateSection({ title: "X", themePresetOverride: "Neon" })).toThrow(MobileApiError);
    expect(() => parseCreateSection({ title: "  " })).toThrow(MobileApiError);
  });

  it("patches only sent fields and guards the merged date range", async () => {
    const { itinerary } = await makeTrip();
    const [section] = await createSection(itinerary.id, {
      title: "Cruise",
      startDate: "2027-03-08",
      endDate: "2027-03-15",
    });
    const res = await updateSectionComposite(
      itinerary.id,
      section.id,
      parsePatchSection({ baseCity: "Singapore", timezone: "Asia/Singapore" })
    );
    expect(res.status).toBe(200);
    const updated = (res.payload as { section: { title: string; baseCity: string } }).section;
    expect(updated.title).toBe("Cruise");
    expect(updated.baseCity).toBe("Singapore");

    // Single-sided edit that inverts the span is refused.
    await expect(
      updateSectionComposite(itinerary.id, section.id, parsePatchSection({ endDate: "2027-03-01" }))
    ).rejects.toMatchObject({ code: "validation_failed" });
  });

  it("refuses sections from another itinerary", async () => {
    const a = await makeTrip();
    const b = await makeTrip();
    const [section] = await createSection(a.itinerary.id, { title: "A only" });
    await expect(
      updateSectionComposite(b.itinerary.id, section.id, parsePatchSection({ title: "Hijack" }))
    ).rejects.toMatchObject({ code: "section_not_found" });
  });

  it("reorders sections and 409s on a stale list", async () => {
    const { itinerary } = await makeTrip();
    const [s1] = await createSection(itinerary.id, { title: "First" });
    const [s2] = await createSection(itinerary.id, { title: "Second" });
    const res = await reorderSectionsComposite(itinerary.id, [s2.id, s1.id], [s1.id, s2.id]);
    expect(res.status).toBe(200);
    const ordered = await getSectionsForItinerary(itinerary.id);
    expect(ordered.map((s) => s.id)).toEqual([s2.id, s1.id]);

    await expect(
      reorderSectionsComposite(itinerary.id, [s1.id, s2.id], [s1.id])
    ).rejects.toMatchObject({ code: "stale_order" });
  });

  it("deletes a section and reports what went with it", async () => {
    const { itinerary } = await makeTrip();
    const [section] = await createSection(itinerary.id, { title: "Doomed" });
    const res = await deleteSectionComposite(itinerary.id, section.id);
    expect(res.status).toBe(200);
    expect((res.payload as { deleted: boolean }).deleted).toBe(true);
    expect(await listSectionsForMobile(itinerary.id)).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------
// Activity logging (Risky fix #47): composites forward the actor.
// ---------------------------------------------------------------------

describe("section activity logging (Risky fix #47)", () => {
  it("createSectionComposite with an actor writes a via-m row", async () => {
    const { itinerary } = await makeTrip();
    const res = await createSectionComposite(
      itinerary.id,
      parseCreateSection({ title: "Logged leg" }),
      { userId: 2, via: "m" }
    );
    const section = (res.payload as { section: { id: number } }).section;
    const rows = await db
      .select()
      .from(activityLog)
      .where(
        and(
          eq(activityLog.entityType, "itinerary_section"),
          eq(activityLog.entityId, section.id)
        )
      );
    expect(rows).toHaveLength(1);
    expect(JSON.parse(rows[0].details ?? "{}")).toMatchObject({
      via: "m",
      label: "Logged leg",
    });
    await db
      .delete(activityLog)
      .where(
        and(
          eq(activityLog.entityType, "itinerary_section"),
          eq(activityLog.entityId, section.id)
        )
      );
  });
});
