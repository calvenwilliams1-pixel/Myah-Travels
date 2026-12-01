import { describe, it, expect, afterAll } from "vitest";
import { eq, like } from "drizzle-orm";
import { db } from "@/lib/db";
import { entities, fieldValues, suggestionEvents } from "@/drizzle/schema";
import {
  getMobileSuggestions,
  parseSuggestionsQuery,
  recordSuggestionTelemetry,
} from "./suggestions";
import { parseStay } from "./stays";
import { MobileApiError, parseCreateSegment, parsePatchSegment } from "./index";

/**
 * /api/m suggestions prefetch + telemetry (2026-11-30).
 * Fixture rows carry a unique marker and are deleted after.
 */

const MARK = `Zzsugg${Date.now()}`;

afterAll(async () => {
  await db.delete(fieldValues).where(like(fieldValues.value, `%${MARK}%`));
  await db.delete(entities).where(like(entities.canonicalName, `%${MARK}%`));
  await db.delete(suggestionEvents).where(like(suggestionEvents.valuePreview, `%${MARK}%`));
});

async function seed() {
  const now = new Date().toISOString();
  await db.insert(entities).values([
    {
      kind: "hotel",
      canonicalName: `Hotel ${MARK} Entity`,
      identity: JSON.stringify({ address: `3 ${MARK} Road` }),
      source: "user",
      useCount: 2,
      lastUsedAt: now,
    },
    {
      kind: "hotel",
      canonicalName: `Hotel ${MARK} Zero`,
      identity: JSON.stringify({}),
      source: "user",
      useCount: 0,
      lastUsedAt: now,
    },
  ]);
  await db.insert(fieldValues).values([
    // Same label as the entity (different case) — entity must win.
    { fieldKey: "stay.hotel_name", value: `hotel ${MARK} entity`, source: "user", useCount: 7, lastUsedAt: now },
    { fieldKey: "stay.hotel_name", value: `Hotel ${MARK} Value`, source: "user", useCount: 3, lastUsedAt: now },
    { fieldKey: "stay.hotel_name", value: `Hotel ${MARK} Gone`, source: "user", useCount: 0, lastUsedAt: now },
    { fieldKey: "segment.title", value: `Dinner ${MARK}`, source: "user", useCount: 1, lastUsedAt: now },
    { fieldKey: "segment.location", value: `Pier ${MARK}`, source: "user", useCount: 1, lastUsedAt: now },
  ]);
}

describe("getMobileSuggestions", () => {
  it("merges entities + values, entity wins dedupe, use_count=0 filtered", async () => {
    await seed();
    const { items } = await getMobileSuggestions("stay_name");
    const mine = items.filter((i) => i.label.includes(MARK));
    const labels = mine.map((i) => i.label);
    expect(labels).toContain(`Hotel ${MARK} Entity`);
    expect(labels).toContain(`Hotel ${MARK} Value`);
    expect(labels).not.toContain(`hotel ${MARK} entity`);
    expect(labels).not.toContain(`Hotel ${MARK} Zero`);
    expect(labels).not.toContain(`Hotel ${MARK} Gone`);
    const ent = mine.find((i) => i.label === `Hotel ${MARK} Entity`)!;
    expect(ent.source).toBe("entity");
    expect(ent.sub).toBe(`3 ${MARK} Road`);
    expect(ent.fill).toEqual({ address: `3 ${MARK} Road` });
  });

  it("segment fields return values only", async () => {
    const titles = await getMobileSuggestions("segment_title");
    expect(titles.items.some((i) => i.label === `Dinner ${MARK}` && i.source === "value")).toBe(true);
    const locs = await getMobileSuggestions("segment_location");
    expect(locs.items.some((i) => i.label === `Pier ${MARK}`)).toBe(true);
  });

  it("respects the cap", async () => {
    const { items } = await getMobileSuggestions("stay_name", 1);
    expect(items).toHaveLength(1);
  });
});

describe("parseSuggestionsQuery", () => {
  it("accepts known fields, rejects unknown fields and extra params", () => {
    expect(parseSuggestionsQuery({ field: "stay_name" })).toBe("stay_name");
    expect(() => parseSuggestionsQuery({ field: "bogus" })).toThrow(MobileApiError);
    expect(() => parseSuggestionsQuery({ field: "stay_name", q: "x" })).toThrow(MobileApiError);
    expect(() => parseSuggestionsQuery({})).toThrow(MobileApiError);
  });
});

describe("recordSuggestionTelemetry", () => {
  it("inserts rows with 60-char previews", async () => {
    const long = `${MARK} ${"x".repeat(100)}`;
    await recordSuggestionTelemetry([
      { field: "stay.hotel_name", event: "accepted", value: long },
    ]);
    const rows = await db
      .select()
      .from(suggestionEvents)
      .where(like(suggestionEvents.valuePreview, `${MARK}%`));
    expect(rows).toHaveLength(1);
    expect(rows[0].event).toBe("accepted");
    expect(rows[0].valuePreview).toHaveLength(60);
  });

  it("is a no-op for empty input", async () => {
    await expect(recordSuggestionTelemetry(undefined)).resolves.toBeUndefined();
    await expect(recordSuggestionTelemetry([])).resolves.toBeUndefined();
  });
});

describe("sugg in stay schemas", () => {
  it("accepts a valid sugg entry, rejects bad event and oversized arrays", () => {
    const base = {
      hotelName: "Hotel X",
      checkInDate: "2027-03-05",
      checkOutDate: "2027-03-08",
    };
    const ok = parseStay({
      ...base,
      sugg: [{ field: "stay.hotel_name", event: "accepted", value: "Hotel X" }],
    });
    expect(ok.sugg).toHaveLength(1);
    expect(() =>
      parseStay({ ...base, sugg: [{ field: "stay.hotel_name", event: "maybe" }] })
    ).toThrow(MobileApiError);
    expect(() =>
      parseStay({
        ...base,
        sugg: Array.from({ length: 5 }, () => ({
          field: "stay.hotel_name",
          event: "accepted" as const,
        })),
      })
    ).toThrow(MobileApiError);
  });
});

describe("sugg in segment schemas", () => {
  it("accepts sugg on create + patch, rejects bad entries", () => {
    const created = parseCreateSegment({
      date: "2027-03-21",
      type: "meal",
      title: "Dinner",
      sugg: [
        { field: "segment.title", event: "accepted", value: "Dinner" },
        { field: "segment.location", event: "typed_fresh", value: "Pier 9" },
      ],
    });
    expect(created.sugg).toHaveLength(2);
    const patched = parsePatchSegment({
      title: "Lunch",
      sugg: [{ field: "segment.title", event: "typed_fresh", value: "Lunch" }],
    });
    expect(patched.sugg).toHaveLength(1);
    expect(() =>
      parseCreateSegment({
        date: "2027-03-21",
        type: "meal",
        title: "Dinner",
        sugg: [{ field: "segment.title", event: "nope" }],
      })
    ).toThrow(MobileApiError);
    expect(() =>
      parsePatchSegment({ sugg: [{ field: "segment.title", event: "accepted", extra: 1 }] })
    ).toThrow(MobileApiError);
  });
});
