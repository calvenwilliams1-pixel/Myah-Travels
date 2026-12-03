import { describe, it, expect, afterAll } from "vitest";
import { and, eq, inArray, like } from "drizzle-orm";
import { db } from "@/lib/db";
import { entities, fieldValues } from "@/drizzle/schema";
import * as recordModule from "./record";
import {
  isRecordableIdentifier,
  recordLegFields,
  recordSectionSave,
  recordSegmentSave,
  recordStaySave,
} from "./record";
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

  it("records cruise line / resort brand only when catalog-matched (consensus B2)", async () => {
    const line = "Royal Caribbean International"; // in data/cruise-lines.json
    const brand = "Sandals Resorts"; // in data/resort-brands.json
    const beforeLine = await fv(FIELD_KEYS.STAY_CRUISE_LINE, line);
    const beforeBrand = await fv(FIELD_KEYS.STAY_RESORT_BRAND, brand);
    try {
      // Case-insensitive match records under the catalog spelling.
      await recordStaySave(null, {
        hotelName: `Ship ${MARK} B2`,
        kind: "cruise",
        cruiseLine: "royal caribbean international",
        resortBrand: "SANDALS RESORTS",
      });
      expect((await fv(FIELD_KEYS.STAY_CRUISE_LINE, line))?.useCount).toBe(
        (beforeLine?.useCount ?? 0) + 1
      );
      expect((await fv(FIELD_KEYS.STAY_RESORT_BRAND, brand))?.useCount).toBe(
        (beforeBrand?.useCount ?? 0) + 1
      );

      // Free-text (non-catalog) values are never recorded.
      const freeLine = `Not A Real Line ${MARK}`;
      const freeBrand = `Not A Real Brand ${MARK}`;
      await recordStaySave(null, {
        hotelName: `Ship ${MARK} B2b`,
        kind: "cruise",
        cruiseLine: freeLine,
        resortBrand: freeBrand,
      });
      expect(await fv(FIELD_KEYS.STAY_CRUISE_LINE, freeLine)).toBeNull();
      expect(await fv(FIELD_KEYS.STAY_RESORT_BRAND, freeBrand)).toBeNull();

      // Switching a catalog value to free text decrements the catalog row.
      await recordStaySave(
        { hotelName: `Ship ${MARK} B2`, kind: "cruise", cruiseLine: line },
        { hotelName: `Ship ${MARK} B2`, kind: "cruise", cruiseLine: freeLine }
      );
      expect((await fv(FIELD_KEYS.STAY_CRUISE_LINE, line))?.useCount).toBe(
        beforeLine?.useCount ?? 0
      );
    } finally {
      // Restore the pre-test state for the real catalog rows.
      if (!beforeLine) {
        await db
          .delete(fieldValues)
          .where(
            and(
              eq(fieldValues.fieldKey, FIELD_KEYS.STAY_CRUISE_LINE),
              eq(fieldValues.value, line)
            )
          );
      }
      if (!beforeBrand) {
        await db
          .delete(fieldValues)
          .where(
            and(
              eq(fieldValues.fieldKey, FIELD_KEYS.STAY_RESORT_BRAND),
              eq(fieldValues.value, brand)
            )
          );
      } else {
        // Brand was incremented once above; put the count back.
        await recordStaySave(
          { hotelName: `Ship ${MARK} B2`, kind: "cruise", resortBrand: brand },
          { hotelName: `Ship ${MARK} B2`, kind: "cruise", resortBrand: null }
        );
      }
    }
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

  it("no live recorder ever writes reference_label / day.title / stay.notes (consensus B2)", async () => {
    // Exercise every live recorder with marker values in every field
    // it accepts, then assert the writerless/free-text keys got
    // nothing. (reference_label and day.title lost their only
    // writers in fix #66; consensus B2 keeps them unrecorded.)
    await recordStaySave(null, {
      hotelName: `Hotel ${MARK} Marker`,
      address: `9 ${MARK} Road`,
      kind: "hotel",
      cruiseLine: `Line ${MARK}`,
      resortBrand: `Brand ${MARK}`,
    });
    await recordSegmentSave(null, { title: `Seg ${MARK}`, location: `Loc ${MARK}` });
    await recordSectionSave(null, { title: `Sec ${MARK}`, baseCity: `City ${MARK}` });
    await recordLegFields({
      travelMode: "flight",
      origin: `Org${MARK}`,
      destination: `Dst${MARK}`,
      operator: `Air ${MARK}`,
      identifier: "AC123",
    });
    // AC123 carries no marker for afterAll to find — undo it here.
    const ac123 = await fv(FIELD_KEYS.LEG_IDENTIFIER, "AC123");
    if (ac123) {
      if ((ac123.useCount ?? 1) <= 1) {
        await db.delete(fieldValues).where(eq(fieldValues.id, ac123.id));
      } else {
        await db
          .update(fieldValues)
          .set({ useCount: (ac123.useCount ?? 1) - 1 })
          .where(eq(fieldValues.id, ac123.id));
      }
    }

    const forbidden = [
      FIELD_KEYS.SEGMENT_REFERENCE_LABEL,
      FIELD_KEYS.DAY_TITLE,
      FIELD_KEYS.STAY_NOTES,
    ];
    const rows = await db
      .select()
      .from(fieldValues)
      .where(
        and(
          inArray(fieldValues.fieldKey, forbidden),
          like(fieldValues.value, `%${MARK}%`)
        )
      );
    expect(rows).toHaveLength(0);
  });
});

describe("recordLegFields guards (consensus B2)", () => {
  it("identifier shape-check accepts flight/train numbers, rejects PNRs and free text", () => {
    for (const ok of ["AC001", "AC 1058", "9K1822", "JY711", "HIKARI 641", "ROMANCECAR 17", "PA123"]) {
      expect(isRecordableIdentifier(ok), ok).toBe(true);
    }
    for (const bad of ["XK7P2Q", "ABC123", "Smith family", "AC123456", "", "  ", "call driver"]) {
      expect(isRecordableIdentifier(bad), bad).toBe(false);
    }
  });

  it("records a flight identifier but never a PNR-shaped one", async () => {
    const pnr = `PNR${MARK.slice(-4)}X`; // e.g. PNR1234X — not flight-shaped
    await recordLegFields({ travelMode: "flight", identifier: "AC777" });
    await recordLegFields({ travelMode: "flight", identifier: pnr });
    const before = await fv(FIELD_KEYS.LEG_IDENTIFIER, "AC777");
    expect(before).not.toBeNull();
    expect(await fv(FIELD_KEYS.LEG_IDENTIFIER, pnr)).toBeNull();
    // Undo the AC777 increment so the clone DB stays tidy.
    await db
      .update(fieldValues)
      .set({ useCount: (before!.useCount ?? 1) - 1 })
      .where(eq(fieldValues.id, before!.id));
    if ((before!.useCount ?? 1) - 1 <= 0) {
      await db.delete(fieldValues).where(eq(fieldValues.id, before!.id));
    }
  });

  it("operator recorded for carrier modes, never for transfer/other (driver-name risk)", async () => {
    const carrier = `Air ${MARK} Carrier`;
    const driver = `Driver ${MARK} Name`;
    await recordLegFields({ travelMode: "flight", operator: carrier });
    await recordLegFields({ travelMode: "transfer", operator: driver });
    await recordLegFields({ travelMode: "other", operator: driver });
    expect((await fv(FIELD_KEYS.LEG_OPERATOR, carrier))?.useCount).toBe(1);
    expect(await fv(FIELD_KEYS.LEG_OPERATOR, driver)).toBeNull();
    expect(await ent("airline", carrier)).not.toBeNull();
    expect(await ent("airline", driver)).toBeNull();
  });
});
