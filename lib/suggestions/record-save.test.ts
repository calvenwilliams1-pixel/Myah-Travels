import { describe, it, expect, afterAll } from "vitest";
import { and, eq, like } from "drizzle-orm";
import { db } from "@/lib/db";
import { entities, fieldValues } from "@/drizzle/schema";
import * as recordModule from "./record";
import { recordSegmentSave, recordStaySave } from "./record";
import { FIELD_KEYS } from "./field-keys";

/**
 * Mobile record-on-save (suggestions on /m, 2026-11-30).
 * Change-only recording + rename decrement, allowlisted fields.
 * Fixture values carry a unique marker and are deleted after.
 */

const MARK = `Zztest${Date.now()}`;

afterAll(async () => {
  await db.delete(fieldValues).where(like(fieldValues.value, `%${MARK}%`));
  await db.delete(entities).where(like(entities.canonicalName, `%${MARK}%`));
});

async function fv(fieldKey: string, value: string) {
  const rows = await db
    .select()
    .from(fieldValues)
    .where(and(eq(fieldValues.fieldKey, fieldKey), eq(fieldValues.value, value)))
    .limit(1);
  return rows[0] ?? null;
}

async function ent(kind: string, canonicalName: string) {
  const rows = await db
    .select()
    .from(entities)
    .where(and(eq(entities.kind, kind), eq(entities.canonicalName, canonicalName)))
    .limit(1);
  return rows[0] ?? null;
}

describe("recordStaySave", () => {
  it("records name, address, and a hotel entity on create", async () => {
    const name = `Hotel ${MARK} Alpha`;
    const address = `1 ${MARK} Street`;
    await recordStaySave(null, { hotelName: name, address, kind: "hotel" });

    expect((await fv(FIELD_KEYS.STAY_HOTEL_NAME, name))?.useCount).toBe(1);
    expect((await fv(FIELD_KEYS.STAY_ADDRESS, address))?.useCount).toBe(1);
    const e = await ent("hotel", name);
    expect(e?.useCount).toBe(1);
    expect(JSON.parse(e!.identity)).toEqual({ address });
  });

  it("is a no-op when nothing changed", async () => {
    const name = `Hotel ${MARK} Alpha`;
    const address = `1 ${MARK} Street`;
    await recordStaySave(
      { hotelName: name, address, kind: "hotel" },
      { hotelName: name, address, kind: "hotel" }
    );
    expect((await fv(FIELD_KEYS.STAY_HOTEL_NAME, name))?.useCount).toBe(1);
    expect((await ent("hotel", name))?.useCount).toBe(1);
  });

  it("rename decrements the old key (row survives at 0) and records the new", async () => {
    const oldName = `Hotel ${MARK} Alpha`;
    const newName = `Hotel ${MARK} Beta`;
    const address = `1 ${MARK} Street`;
    await recordStaySave(
      { hotelName: oldName, address, kind: "hotel" },
      { hotelName: newName, address, kind: "hotel" }
    );
    const oldFv = await fv(FIELD_KEYS.STAY_HOTEL_NAME, oldName);
    expect(oldFv).not.toBeNull();
    expect(oldFv?.useCount).toBe(0);
    expect((await fv(FIELD_KEYS.STAY_HOTEL_NAME, newName))?.useCount).toBe(1);
    expect((await ent("hotel", oldName))?.useCount).toBe(0);
    const newEnt = await ent("hotel", newName);
    expect(newEnt?.useCount).toBe(1);
    expect(JSON.parse(newEnt!.identity)).toEqual({ address });
  });

  it("address-only change refreshes the entity identity", async () => {
    const name = `Hotel ${MARK} Beta`;
    const oldAddress = `1 ${MARK} Street`;
    const newAddress = `2 ${MARK} Avenue`;
    await recordStaySave(
      { hotelName: name, address: oldAddress, kind: "hotel" },
      { hotelName: name, address: newAddress, kind: "hotel" }
    );
    expect((await fv(FIELD_KEYS.STAY_ADDRESS, newAddress))?.useCount).toBe(1);
    expect((await fv(FIELD_KEYS.STAY_ADDRESS, oldAddress))?.useCount).toBe(0);
    const e = await ent("hotel", name);
    expect(JSON.parse(e!.identity)).toEqual({ address: newAddress });
  });

  it("cruise names land in stay.ship and never become hotel entities", async () => {
    const ship = `Ship ${MARK} One`;
    await recordStaySave(null, { hotelName: ship, address: null, kind: "cruise" });
    expect((await fv(FIELD_KEYS.STAY_SHIP, ship))?.useCount).toBe(1);
    expect(await fv(FIELD_KEYS.STAY_HOTEL_NAME, ship)).toBeNull();
    expect(await ent("hotel", ship)).toBeNull();
  });

  it("normalizes like the backfill (title-case + collapse)", async () => {
    const raw = `  hotel   ${MARK.toLowerCase()}   gamma `;
    const expected = `Hotel ${MARK} Gamma`;
    await recordStaySave(null, { hotelName: raw, address: null, kind: "hotel" });
    expect((await fv(FIELD_KEYS.STAY_HOTEL_NAME, expected))?.useCount).toBe(1);
    expect((await ent("hotel", expected))?.useCount).toBe(1);
  });

  it("never throws on empty input", async () => {
    await expect(recordStaySave(null, {})).resolves.toBeUndefined();
    await expect(
      recordStaySave({ hotelName: " ", address: null, kind: null }, { hotelName: null })
    ).resolves.toBeUndefined();
  });
});

describe("recordSegmentSave", () => {
  it("records title and location on create; unchanged is a no-op", async () => {
    const title = `Dinner ${MARK}`;
    const location = `Pier ${MARK}`;
    await recordSegmentSave(null, { title, location });
    expect((await fv(FIELD_KEYS.SEGMENT_TITLE, title))?.useCount).toBe(1);
    expect((await fv(FIELD_KEYS.SEGMENT_LOCATION, location))?.useCount).toBe(1);

    await recordSegmentSave({ title, location }, { title, location });
    expect((await fv(FIELD_KEYS.SEGMENT_TITLE, title))?.useCount).toBe(1);
    expect((await fv(FIELD_KEYS.SEGMENT_LOCATION, location))?.useCount).toBe(1);
  });

  it("rename decrements the old title; clearing location decrements it", async () => {
    const oldTitle = `Dinner ${MARK}`;
    const newTitle = `Supper ${MARK}`;
    const location = `Pier ${MARK}`;
    await recordSegmentSave(
      { title: oldTitle, location },
      { title: newTitle, location: null }
    );
    expect((await fv(FIELD_KEYS.SEGMENT_TITLE, oldTitle))?.useCount).toBe(0);
    expect((await fv(FIELD_KEYS.SEGMENT_TITLE, newTitle))?.useCount).toBe(1);
    expect((await fv(FIELD_KEYS.SEGMENT_LOCATION, location))?.useCount).toBe(0);
  });

  it("decrement floors at 0", async () => {
    const title = `Supper ${MARK}`;
    await recordSegmentSave({ title, location: null }, { title: `Brunch ${MARK}`, location: null });
    await recordSegmentSave({ title, location: null }, { title: `Brunch ${MARK}`, location: null });
    expect((await fv(FIELD_KEYS.SEGMENT_TITLE, title))?.useCount).toBe(0);
  });

  it("never throws on empty input", async () => {
    await expect(recordSegmentSave(null, {})).resolves.toBeUndefined();
  });
});

describe("dead recorders stay deleted (Risky fix #66)", () => {
  it("record.ts exports no notes/free-text recorder", () => {
    // The pre-allowlist recorders wrote stay.notes and other free text
    // into suggestion memory. They had zero callers and were deleted;
    // re-adding one should fail here, not in production.
    const exports_ = recordModule as Record<string, unknown>;
    expect(exports_.recordStayFields).toBeUndefined();
    expect(exports_.recordSegmentFields).toBeUndefined();
    expect(exports_.recordSectionFields).toBeUndefined();
    expect(exports_.recordDayFields).toBeUndefined();
    // Live allowlist recorders remain.
    expect(typeof exports_.recordStaySave).toBe("function");
    expect(typeof exports_.recordSegmentSave).toBe("function");
    expect(typeof exports_.recordSectionSave).toBe("function");
    expect(typeof exports_.recordLegFields).toBe("function");
  });
});
