// Toronto wall-time conversion tests (parity slice B, 2026-12-01).

import { describe, it, expect } from "vitest";
import {
  isoToZonedInputValue,
  zonedInputValueToIso,
  fmtZonedDateTime,
} from "./datetime-local";

describe("isoToZonedInputValue / zonedInputValueToIso", () => {
  it("round-trips winter (EST) and summer (EDT) instants", () => {
    // 2026-01-15 14:30 UTC = 09:30 EST
    expect(isoToZonedInputValue("2026-01-15T14:30:00.000Z")).toBe(
      "2026-01-15T09:30"
    );
    expect(zonedInputValueToIso("2026-01-15T09:30")).toBe(
      "2026-01-15T14:30:00.000Z"
    );
    // 2026-07-15 13:30 UTC = 09:30 EDT
    expect(isoToZonedInputValue("2026-07-15T13:30:00.000Z")).toBe(
      "2026-07-15T09:30"
    );
    expect(zonedInputValueToIso("2026-07-15T09:30")).toBe(
      "2026-07-15T13:30:00.000Z"
    );
  });

  it("handles the spring-forward day (2026-03-08)", () => {
    // Clocks jump 02:00 → 03:00 EDT. 07:30 UTC = 03:30 EDT.
    expect(isoToZonedInputValue("2026-03-08T07:30:00.000Z")).toBe(
      "2026-03-08T03:30"
    );
    expect(zonedInputValueToIso("2026-03-08T03:30")).toBe(
      "2026-03-08T07:30:00.000Z"
    );
    // Just before the jump: 06:30 UTC = 01:30 EST.
    expect(zonedInputValueToIso("2026-03-08T01:30")).toBe(
      "2026-03-08T06:30:00.000Z"
    );
  });

  it("handles the fall-back day (2026-11-01)", () => {
    // Clocks fall back 02:00 EDT → 01:00 EST. 08:30 UTC = 03:30 EST.
    expect(isoToZonedInputValue("2026-11-01T08:30:00.000Z")).toBe(
      "2026-11-01T03:30"
    );
    expect(zonedInputValueToIso("2026-11-01T03:30")).toBe(
      "2026-11-01T08:30:00.000Z"
    );
    // Before the fallback: 04:30 UTC = 00:30 EDT.
    expect(zonedInputValueToIso("2026-11-01T00:30")).toBe(
      "2026-11-01T04:30:00.000Z"
    );
  });

  it("rejects malformed input values", () => {
    expect(zonedInputValueToIso("")).toBeNull();
    expect(zonedInputValueToIso("tomorrow")).toBeNull();
    expect(zonedInputValueToIso("2026-13-40T25:99")).toBeNull();
    expect(isoToZonedInputValue("not-a-date")).toBe("");
  });

  it("formats display strings in Toronto time", () => {
    const out = fmtZonedDateTime("2026-12-05T14:00:00.000Z");
    expect(out).toContain("Dec 5");
    expect(out).toContain("9:00");
    expect(fmtZonedDateTime(null)).toBe("");
    expect(fmtZonedDateTime("junk")).toBe("");
  });
});
