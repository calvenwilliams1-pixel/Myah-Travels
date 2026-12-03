import { describe, it, expect } from "vitest";
import {
  INITIAL_SAVE_STATUS,
  SAVE_FAILURE_REASONS,
  SAVE_TIMEOUT_MS,
  isSaveFailureReason,
  parseSaveFailed,
  reduceSaveStatus,
  saveFailureCopy,
  type SaveStatusState,
} from "./save-status";
import {
  PRECACHE_FAILURE_REASONS,
  isPrecacheFailureReason,
  dominantPrecacheFailure,
} from "@/lib/portal-sw";

// Page-side save state machine (bug-hunt pwa R8): the card must
// always leave "Saving your trip…" — worker-reported failure,
// page-side timeout, ready, or removed — and failure must never
// read as ready (the offline-ready beacon keys off ready only).

const saving: SaveStatusState = { phase: "saving", updatedAt: null, failReason: null };
const ready: SaveStatusState = {
  phase: "ready",
  updatedAt: "2026-12-02T12:00:00Z",
  failReason: null,
};
const failed: SaveStatusState = {
  phase: "failed",
  updatedAt: null,
  failReason: "network",
};
const removed: SaveStatusState = { phase: "removed", updatedAt: null, failReason: null };

describe("failure reasons", () => {
  it("page reasons are the worker reasons plus the page-side timeout", () => {
    expect([...SAVE_FAILURE_REASONS]).toEqual([
      ...PRECACHE_FAILURE_REASONS,
      "timeout",
    ]);
  });

  it("validators accept only known reasons", () => {
    for (const r of PRECACHE_FAILURE_REASONS) {
      expect(isPrecacheFailureReason(r)).toBe(true);
      expect(isSaveFailureReason(r)).toBe(true);
    }
    expect(isSaveFailureReason("timeout")).toBe(true);
    expect(isPrecacheFailureReason("timeout")).toBe(false);
    expect(isSaveFailureReason("quota")).toBe(false);
    expect(isSaveFailureReason(null)).toBe(false);
    expect(isSaveFailureReason(42)).toBe(false);
    expect(isPrecacheFailureReason(undefined)).toBe(false);
  });

  it("dominant failure: network outranks http outranks incomplete", () => {
    expect(dominantPrecacheFailure({ network: true, http: true })).toBe("network");
    expect(dominantPrecacheFailure({ http: true })).toBe("http");
    expect(dominantPrecacheFailure({})).toBe("incomplete");
    expect(dominantPrecacheFailure({ network: false, http: false })).toBe(
      "incomplete"
    );
  });

  it("parseSaveFailed validates the worker record", () => {
    expect(parseSaveFailed({ reason: "http", at: "2026-12-02T12:00:00Z" })).toEqual({
      reason: "http",
      at: "2026-12-02T12:00:00Z",
    });
    expect(parseSaveFailed({ reason: "bogus", at: "x" })).toBeNull();
    expect(parseSaveFailed(null)).toBeNull();
    expect(parseSaveFailed("network")).toBeNull();
    expect(parseSaveFailed({ reason: "network" })).toEqual({
      reason: "network",
      at: "",
    });
  });
});

describe("reduceSaveStatus (pwa R8)", () => {
  it("starts saving", () => {
    expect(INITIAL_SAVE_STATUS.phase).toBe("saving");
  });

  it("worker failure surfaces from saving, with its reason", () => {
    const next = reduceSaveStatus(saving, { type: "cache-failed", reason: "http" });
    expect(next.phase).toBe("failed");
    expect(next.failReason).toBe("http");
  });

  it("failure never reads as ready", () => {
    for (const reason of SAVE_FAILURE_REASONS) {
      const next = reduceSaveStatus(saving, { type: "cache-failed", reason });
      expect(next.phase).not.toBe("ready");
    }
    const viaReply = reduceSaveStatus(saving, {
      type: "status-reply",
      ready: false,
      optedOut: false,
      updatedAt: null,
      saveFailed: { reason: "incomplete", at: "2026-12-02T12:00:00Z" },
    });
    expect(viaReply.phase).toBe("failed");
    expect(viaReply.failReason).toBe("incomplete");
  });

  it("timeout exits the saving state", () => {
    const next = reduceSaveStatus(saving, { type: "timeout" });
    expect(next.phase).toBe("failed");
    expect(next.failReason).toBe("timeout");
  });

  it("timeout is a no-op outside saving", () => {
    expect(reduceSaveStatus(ready, { type: "timeout" })).toBe(ready);
    expect(reduceSaveStatus(failed, { type: "timeout" })).toBe(failed);
    expect(reduceSaveStatus(removed, { type: "timeout" })).toBe(removed);
  });

  it("retry returns a failed save to saving and clears the reason", () => {
    const next = reduceSaveStatus(failed, { type: "retry" });
    expect(next.phase).toBe("saving");
    expect(next.failReason).toBeNull();
    // Retry elsewhere does nothing (no double-fills from ready).
    expect(reduceSaveStatus(ready, { type: "retry" })).toBe(ready);
    expect(reduceSaveStatus(saving, { type: "retry" })).toBe(saving);
    expect(reduceSaveStatus(removed, { type: "retry" })).toBe(removed);
  });

  it("success after retry (or a slow fill) clears the failure", () => {
    const retried = reduceSaveStatus(failed, { type: "retry" });
    const done = reduceSaveStatus(retried, {
      type: "cache-ready",
      updatedAt: "2026-12-02T12:05:00Z",
    });
    expect(done.phase).toBe("ready");
    expect(done.failReason).toBeNull();
    expect(done.updatedAt).toBe("2026-12-02T12:05:00Z");
    // Late ready straight from failed (fill outlived the timeout).
    const late = reduceSaveStatus(failed, {
      type: "cache-ready",
      updatedAt: "2026-12-02T12:06:00Z",
    });
    expect(late.phase).toBe("ready");
  });

  it("a failed re-fill never un-readies a good copy", () => {
    expect(reduceSaveStatus(ready, { type: "cache-failed", reason: "network" })).toBe(
      ready
    );
    const viaReply = reduceSaveStatus(ready, {
      type: "status-reply",
      ready: false,
      optedOut: false,
      updatedAt: null,
      saveFailed: { reason: "network", at: "2026-12-02T12:00:00Z" },
    });
    expect(viaReply).toBe(ready);
  });

  it("removed wins over late ready and late failure (pwa R11)", () => {
    expect(
      reduceSaveStatus(removed, { type: "cache-ready", updatedAt: "2026-12-02T12:00:00Z" })
    ).toBe(removed);
    expect(reduceSaveStatus(removed, { type: "cache-failed", reason: "network" })).toBe(
      removed
    );
    expect(reduceSaveStatus(saving, { type: "removed" }).phase).toBe("removed");
    expect(reduceSaveStatus(failed, { type: "removed" }).phase).toBe("removed");
    expect(reduceSaveStatus(ready, { type: "removed" }).phase).toBe("removed");
  });

  it("status-reply optedOut means removed, whatever else it says", () => {
    const next = reduceSaveStatus(saving, {
      type: "status-reply",
      ready: true,
      optedOut: true,
      updatedAt: "2026-12-02T12:00:00Z",
      saveFailed: { reason: "network", at: "2026-12-02T12:00:00Z" },
    });
    expect(next.phase).toBe("removed");
  });

  it("status-reply ready beats a stale failure record", () => {
    const next = reduceSaveStatus(failed, {
      type: "status-reply",
      ready: true,
      optedOut: false,
      updatedAt: "2026-12-02T12:10:00Z",
      saveFailed: { reason: "network", at: "2026-12-02T12:00:00Z" },
    });
    expect(next.phase).toBe("ready");
    expect(next.failReason).toBeNull();
  });

  it("status-reply not-ready without a failure keeps saving", () => {
    const next = reduceSaveStatus(saving, {
      type: "status-reply",
      ready: false,
      optedOut: false,
      updatedAt: null,
      saveFailed: null,
    });
    expect(next.phase).toBe("saving");
  });

  it("reenable returns removed to saving; ready is untouched", () => {
    expect(reduceSaveStatus(removed, { type: "reenabled" }).phase).toBe("saving");
    expect(reduceSaveStatus(ready, { type: "reenabled" })).toBe(ready);
  });

  it("cache probe: hit is ready, miss keeps saving, removed ignores both", () => {
    expect(reduceSaveStatus(saving, { type: "probe", ready: true }).phase).toBe(
      "ready"
    );
    expect(reduceSaveStatus(saving, { type: "probe", ready: false }).phase).toBe(
      "saving"
    );
    expect(reduceSaveStatus(removed, { type: "probe", ready: true })).toBe(removed);
    // A probe miss must not resurrect saving over a shown failure.
    expect(reduceSaveStatus(failed, { type: "probe", ready: false })).toBe(failed);
  });
});

describe("saveFailureCopy", () => {
  it("connection copy for network-class failures", () => {
    for (const reason of ["network", "http", "incomplete", "timeout", null] as const) {
      expect(saveFailureCopy(reason)).toBe(
        "We couldn't save your trip for offline use. Check your connection, then try again."
      );
    }
  });

  it("sign-in copy for the no-precache first-launch case", () => {
    expect(saveFailureCopy("no-precache")).toBe(
      "We couldn't save your trip for offline use. Open your trip link again, then try again."
    );
  });

  it("timeout bound is 60s (generous for slow fills, never infinite)", () => {
    expect(SAVE_TIMEOUT_MS).toBe(60000);
  });
});

describe("itinerary-updated freshness (pwa R9)", () => {
  it("refreshes updatedAt on a ready copy", () => {
    expect(
      reduceSaveStatus(ready, {
        type: "itinerary-updated",
        updatedAt: "2026-12-02T14:00:00Z",
      })
    ).toEqual({ phase: "ready", updatedAt: "2026-12-02T14:00:00Z", failReason: null });
  });

  it("null updatedAt keeps the previous stamp", () => {
    expect(reduceSaveStatus(ready, { type: "itinerary-updated", updatedAt: null })).toEqual(ready);
  });

  it("never readies a saving or failed copy", () => {
    expect(
      reduceSaveStatus(saving, { type: "itinerary-updated", updatedAt: "2026-12-02T14:00:00Z" })
    ).toEqual(saving);
    expect(
      reduceSaveStatus(failed, { type: "itinerary-updated", updatedAt: "2026-12-02T14:00:00Z" })
    ).toEqual(failed);
  });

  it("removed stays removed", () => {
    expect(
      reduceSaveStatus(removed, { type: "itinerary-updated", updatedAt: "2026-12-02T14:00:00Z" })
    ).toEqual(removed);
  });
});
