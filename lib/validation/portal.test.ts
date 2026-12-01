import { describe, expect, it } from "vitest";
import { AddPortalSpecificItemSchema } from "./portal";

describe("AddPortalSpecificItemSchema displayMode (parity pass)", () => {
  const base = { title: "Note", type: "text" as const };

  it("accepts card and full", () => {
    expect(AddPortalSpecificItemSchema.safeParse({ ...base, displayMode: "card" }).success).toBe(true);
    expect(AddPortalSpecificItemSchema.safeParse({ ...base, displayMode: "full" }).success).toBe(true);
  });

  it("accepts an omitted displayMode (per-type default applies)", () => {
    expect(AddPortalSpecificItemSchema.safeParse(base).success).toBe(true);
  });

  it("rejects unknown display modes", () => {
    expect(AddPortalSpecificItemSchema.safeParse({ ...base, displayMode: "wide" }).success).toBe(false);
  });
});
