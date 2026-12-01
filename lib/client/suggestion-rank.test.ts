import { describe, it, expect } from "vitest";
import { filterAndRank, type RankableSuggestion } from "./suggestion-rank";

function item(
  label: string,
  useCount = 1,
  source: "entity" | "value" = "value",
  lastUsedAt = "2026-01-01T00:00:00.000Z"
): RankableSuggestion {
  return { label, useCount, source, lastUsedAt };
}

describe("filterAndRank", () => {
  it("returns nothing under 2 chars or with no match", () => {
    const items = [item("Hotel Niwa Tokyo")];
    expect(filterAndRank(items, "")).toEqual([]);
    expect(filterAndRank(items, "h")).toEqual([]);
    expect(filterAndRank(items, "zz")).toEqual([]);
  });

  it("ranks prefix > word-start > substring", () => {
    const items = [
      item("The Grand Hotel"), // substring "hotel" mid-word? no: word-start "Hotel" -> tier 1
      item("Hotel Niwa Tokyo"), // prefix -> tier 0
      item("Seahotel Lodge"), // substring -> tier 2
    ];
    const out = filterAndRank(items, "hotel");
    expect(out.map((i) => i.label)).toEqual([
      "Hotel Niwa Tokyo",
      "The Grand Hotel",
      "Seahotel Lodge",
    ]);
  });

  it("entities beat values within a tier, then use_count, then recency", () => {
    const items = [
      item("Hotel Value", 9, "value"),
      item("Hotel Entity", 1, "entity"),
      item("Hotel Busy", 5, "value"),
      item("Hotel Recent", 5, "value", "2026-06-01T00:00:00.000Z"),
    ];
    const out = filterAndRank(items, "hotel");
    expect(out.map((i) => i.label)).toEqual([
      "Hotel Entity", // entity beats values despite lower count
      "Hotel Value", // then use_count 9
      "Hotel Recent", // use_count 5, newer
      "Hotel Busy", // use_count 5, older
    ]);
  });

  it("is case-insensitive and caps at max", () => {
    const items = Array.from({ length: 9 }, (_, i) => item(`Hotel ${i}`));
    expect(filterAndRank(items, "HOTEL")).toHaveLength(5);
    expect(filterAndRank(items, "hotel", 3)).toHaveLength(3);
  });

  it("word-start matches across hyphens", () => {
    const items = [item("Riu Palace"), item("Beach-Riu Resort")];
    const out = filterAndRank(items, "riu");
    expect(out.map((i) => i.label)).toEqual(["Riu Palace", "Beach-Riu Resort"]);
  });
});
