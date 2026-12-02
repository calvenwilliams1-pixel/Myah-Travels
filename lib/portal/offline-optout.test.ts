import { describe, it, expect, beforeEach } from "vitest";
import {
  offlineRemovedStorageKey,
  readOfflineRemoved,
  writeOfflineRemoved,
} from "./offline-optout";

// Page-side mirror of the worker tombstone (bug-hunt pwa R11):
// per-portal, device-local, cleared only by explicit re-enable.

beforeEach(() => {
  localStorage.clear();
});

describe("offlineRemovedStorageKey", () => {
  it("is per-portal", () => {
    expect(offlineRemovedStorageKey("japan-2026")).toBe(
      "mct-offline-removed-japan-2026"
    );
    expect(offlineRemovedStorageKey("a-trip")).not.toBe(
      offlineRemovedStorageKey("b-trip")
    );
  });
});

describe("read/writeOfflineRemoved", () => {
  it("defaults to not removed", () => {
    expect(readOfflineRemoved("japan-2026")).toBe(false);
  });

  it("round-trips a removal and its explicit re-enable", () => {
    writeOfflineRemoved("japan-2026", true);
    expect(readOfflineRemoved("japan-2026")).toBe(true);
    writeOfflineRemoved("japan-2026", false);
    expect(readOfflineRemoved("japan-2026")).toBe(false);
  });

  it("isolates portals from each other", () => {
    writeOfflineRemoved("a-trip", true);
    expect(readOfflineRemoved("a-trip")).toBe(true);
    expect(readOfflineRemoved("b-trip")).toBe(false);
    writeOfflineRemoved("b-trip", true);
    writeOfflineRemoved("a-trip", false);
    expect(readOfflineRemoved("a-trip")).toBe(false);
    expect(readOfflineRemoved("b-trip")).toBe(true);
  });

  it("tolerates storage failures (private mode)", () => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = () => {
      throw new Error("denied");
    };
    try {
      expect(() => writeOfflineRemoved("japan-2026", true)).not.toThrow();
    } finally {
      Storage.prototype.setItem = original;
    }
    const originalGet = Storage.prototype.getItem;
    Storage.prototype.getItem = () => {
      throw new Error("denied");
    };
    try {
      expect(readOfflineRemoved("japan-2026")).toBe(false);
    } finally {
      Storage.prototype.getItem = originalGet;
    }
  });
});
