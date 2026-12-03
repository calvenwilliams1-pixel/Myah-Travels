// @vitest-environment node
// Offline outbox drop rule (bugfix slice G, bug hunt 2026-12-02
// pass 4 B1): a queued note is dropped only on 422. 401/403/404/
// 409/429/5xx keep it queued for the next flush. The person-note
// create validator must therefore answer 422 (not 400) or its
// permanent rejections would retry forever.

import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import { MobileApiError } from "./index";
import { parseCreateNote } from "./clients";
import { isPermanentOutboxRejection, outboxRetryDelayMs } from "./outbox";

describe("isPermanentOutboxRejection", () => {
  it("drops only on 422 validation", () => {
    expect(isPermanentOutboxRejection(422)).toBe(true);
  });

  it("keeps the note queued on recoverable failures", () => {
    for (const status of [400, 401, 403, 404, 409, 415, 429, 500, 502, 503]) {
      expect(isPermanentOutboxRejection(status), `status ${status}`).toBe(false);
    }
  });
});

describe("both outboxes use the shared rule", () => {
  const root = path.resolve(__dirname, "../..");
  for (const rel of [
    "components/mobile/NotepadScreen.tsx",
    "components/mobile/PersonDetail.tsx",
  ]) {
    it(`${rel} drops via isPermanentOutboxRejection, never on any 4xx`, () => {
      const src = fs.readFileSync(path.join(root, rel), "utf8");
      expect(src).toContain("isPermanentOutboxRejection(res.status)");
      expect(src).not.toContain("res.status >= 400");
    });
  }
});

describe("parseCreateNote validation status", () => {
  it("answers 422 validation_failed so the outbox can drop it for good", () => {
    let err: unknown = null;
    try {
      parseCreateNote({ content: "   " });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(MobileApiError);
    const e = err as MobileApiError;
    expect(e.status).toBe(422);
    expect(e.code).toBe("validation_failed");
  });

  it("still accepts a valid note", () => {
    expect(parseCreateNote({ content: "Allergic to peanuts" })).toEqual({
      content: "Allergic to peanuts",
      portalId: null,
    });
  });
});

describe("outboxRetryDelayMs (pass4-jobs R5)", () => {
  it("doubles from the 5s base and caps at 60s", () => {
    expect(outboxRetryDelayMs(0)).toBe(5000);
    expect(outboxRetryDelayMs(1)).toBe(10000);
    expect(outboxRetryDelayMs(2)).toBe(20000);
    expect(outboxRetryDelayMs(3)).toBe(40000);
    expect(outboxRetryDelayMs(4)).toBe(60000);
    expect(outboxRetryDelayMs(10)).toBe(60000);
  });

  it("treats negative/NaN attempts as the base delay", () => {
    expect(outboxRetryDelayMs(-1)).toBe(5000);
    expect(outboxRetryDelayMs(Number.NaN)).toBe(5000);
  });
});

describe("both outboxes continue past failures and retry (pass4-jobs R5)", () => {
  const root = path.resolve(__dirname, "../..");
  for (const rel of [
    "components/mobile/NotepadScreen.tsx",
    "components/mobile/PersonDetail.tsx",
  ]) {
    it(`${rel} has no head-of-line break and schedules backoff retries`, () => {
      const src = fs.readFileSync(path.join(root, rel), "utf8");
      expect(src).not.toContain("break; // offline");
      expect(src).toContain("outboxRetryDelayMs(retryAttemptRef.current)");
      expect(src).toContain("removeQueuedNote");
    });
  }
});
