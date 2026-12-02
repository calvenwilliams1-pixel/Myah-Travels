// Phone post editor save-engine decisions (bug-hunt pass1-r1
// R14): publish must never proceed on a stale revision, and a
// section removal on a published post stages until the explicit
// Save instead of flushing pending typing live.

import { describe, it, expect } from "vitest";
import {
  flushDecision,
  stageRemoval,
  unstageRemoval,
  pendingRemovalIds,
  clearSentRemovals,
  type StagedRemovals,
} from "./post-editor-save";

const idle = { inFlight: false, queued: false, composing: false };

describe("flushDecision", () => {
  it("proceeds only when the save landed and the engine is idle", () => {
    expect(flushDecision({ saved: true, conflict: false, ...idle })).toBe(
      "proceed"
    );
  });

  it("retries when a follow-up save is queued behind a landed save", () => {
    expect(
      flushDecision({ saved: true, conflict: false, inFlight: true, queued: false, composing: false })
    ).toBe("retry");
    expect(
      flushDecision({ saved: true, conflict: false, inFlight: false, queued: true, composing: false })
    ).toBe("retry");
  });

  it("retries when the save was queued behind an in-flight save (the publish race)", () => {
    // doSave returns false immediately while a save is on the
    // wire. The old gate proceeded here and published on the
    // pre-save revision.
    expect(
      flushDecision({ saved: false, conflict: false, inFlight: true, queued: true, composing: false })
    ).toBe("retry");
  });

  it("retries while IME composition defers the save", () => {
    expect(
      flushDecision({ saved: false, conflict: false, inFlight: false, queued: true, composing: true })
    ).toBe("retry");
    expect(
      flushDecision({ saved: false, conflict: false, inFlight: false, queued: false, composing: true })
    ).toBe("retry");
  });

  it("blocks on a real save failure with nothing in flight", () => {
    // Network error / 5xx / 401: doSave already surfaced the
    // error; Publish must not proceed on the stale revision.
    expect(flushDecision({ saved: false, conflict: false, ...idle })).toBe(
      "blocked"
    );
  });

  it("blocks on conflict regardless of save outcome", () => {
    expect(flushDecision({ saved: false, conflict: true, ...idle })).toBe(
      "blocked"
    );
    expect(flushDecision({ saved: true, conflict: true, ...idle })).toBe(
      "blocked"
    );
    expect(
      flushDecision({ saved: false, conflict: true, inFlight: true, queued: true, composing: false })
    ).toBe("blocked");
  });
});

describe("staged removals (published posts)", () => {
  const entry = (id: string) => ({
    block: { id, type: "quickFacts", data: { facts: [] } },
    index: 2,
    label: "Quick facts",
  });

  it("staged ids ride the next save payload in stage order", () => {
    const staged: StagedRemovals = new Map();
    stageRemoval(staged, "qf1", entry("qf1"));
    stageRemoval(staged, "v1", entry("v1"));
    expect(pendingRemovalIds(staged)).toEqual(["qf1", "v1"]);
  });

  it("unstage (undo before save) removes the id and returns the entry", () => {
    const staged: StagedRemovals = new Map();
    stageRemoval(staged, "qf1", entry("qf1"));
    const back = unstageRemoval(staged, "qf1");
    expect(back?.label).toBe("Quick facts");
    expect(pendingRemovalIds(staged)).toEqual([]);
    // Not staged anymore: a second unstage is a no-op miss (the
    // caller falls back to the server restore path).
    expect(unstageRemoval(staged, "qf1")).toBeUndefined();
  });

  it("clearing after a save removes only the ids that were sent", () => {
    const staged: StagedRemovals = new Map();
    stageRemoval(staged, "qf1", entry("qf1"));
    // qf1 rides the save; v1 is staged while it is in flight.
    const sent = pendingRemovalIds(staged);
    stageRemoval(staged, "v1", entry("v1"));
    clearSentRemovals(staged, sent);
    expect(pendingRemovalIds(staged)).toEqual(["v1"]);
  });

  it("clearing with no sent ids leaves everything staged", () => {
    const staged: StagedRemovals = new Map();
    stageRemoval(staged, "qf1", entry("qf1"));
    clearSentRemovals(staged, []);
    expect(pendingRemovalIds(staged)).toEqual(["qf1"]);
  });
});
