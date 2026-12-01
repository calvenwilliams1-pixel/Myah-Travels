// @vitest-environment node
// Phone welcome API composites (welcome editor, 2026-11-30).
// Runs against the clone's real site.db; the welcome settings
// rows are snapshotted and restored exactly.

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "crypto";
import { eq, inArray, like } from "drizzle-orm";
import { db } from "@/lib/db";
import { idempotencyKeys, settings } from "@/drizzle/schema";
import { MobileApiError, withIdempotency } from "./index";
import {
  getWelcomeForMobile,
  parseWelcomePut,
  putWelcomeComposite,
  type WelcomePutInput,
} from "./welcome";
import { getWelcomeState } from "@/lib/welcome-server";
import type { WelcomeContent } from "@/lib/welcome";

let savedRows: { key: string; value: string | null; updatedAt: string | null }[] = [];

beforeAll(async () => {
  savedRows = await db
    .select()
    .from(settings)
    .where(inArray(settings.key, ["welcome_template", "welcome_content"]));
});

afterAll(async () => {
  await db
    .delete(settings)
    .where(inArray(settings.key, ["welcome_template", "welcome_content"]));
  for (const row of savedRows) {
    await db.insert(settings).values(row);
  }
  await db
    .delete(idempotencyKeys)
    .where(like(idempotencyKeys.endpoint, "%/welcome%"));
});

function content(over: Partial<WelcomeContent> = {}): WelcomeContent {
  return {
    photo: "",
    photoFocal: "center",
    heading: "Hello from the test",
    text: "Words.",
    buttonLabel: "Plan a trip",
    buttonHref: "/contact",
    ...over,
  };
}

function put(input: WelcomePutInput, key = randomUUID()) {
  return withIdempotency({
    key,
    endpoint: "PUT /api/m/welcome",
    userId: 2,
    body: input,
    execute: (tx) => putWelcomeComposite(tx, input),
  });
}

describe("parseWelcomePut", () => {
  it("accepts a whole document", () => {
    const input = parseWelcomePut({
      baseHash: "abc",
      template: "overlay",
      content: content(),
    });
    expect(input.template).toBe("overlay");
  });

  it("rejects missing fields and unknown keys with 422 validation", () => {
    for (const bad of [
      { template: "overlay", content: content() },
      { baseHash: "x", template: "canvas", content: content() },
      { baseHash: "x", template: "banner", content: { heading: "hi" } },
      { baseHash: "x", template: "banner", content: content(), extra: 1 },
    ]) {
      let caught: unknown = null;
      try {
        parseWelcomePut(bad);
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(MobileApiError);
      expect((caught as MobileApiError).status).toBe(422);
      expect((caught as MobileApiError).code).toBe("validation");
    }
  });
});

describe("putWelcomeComposite", () => {
  it("saves and returns the new baseHash", () => {
    const before = getWelcomeForMobile();
    const res = put({
      baseHash: before.baseHash,
      template: "split",
      content: content({ heading: "Saved heading" }),
    });
    expect(res.status).toBe(200);
    const payload = res.payload as { baseHash: string; updatedAt: string };
    expect(payload.baseHash).not.toBe(before.baseHash);
    const after = getWelcomeForMobile();
    expect(after.template).toBe("split");
    expect(after.content.heading).toBe("Saved heading");
    expect(after.baseHash).toBe(payload.baseHash);
  });

  it("409s with the current document on a stale baseHash", () => {
    const current = getWelcomeForMobile();
    const res = put({
      baseHash: "stale-hash",
      template: "banner",
      content: content({ heading: "Clobber attempt" }),
    });
    expect(res.status).toBe(409);
    const payload = res.payload as {
      error: { code: string };
      current: { content: WelcomeContent; baseHash: string };
    };
    expect(payload.error.code).toBe("stale_edit");
    expect(payload.current.baseHash).toBe(current.baseHash);
    expect(payload.current.content.heading).toBe(current.content.heading);
    // Nothing was written.
    expect(getWelcomeState().baseHash).toBe(current.baseHash);
  });

  it("422s with field names on over-cap text", () => {
    const current = getWelcomeForMobile();
    let caught: unknown = null;
    try {
      put({
        baseHash: current.baseHash,
        template: "banner",
        content: content({ text: "x".repeat(1001) }),
      });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(MobileApiError);
    expect((caught as MobileApiError).status).toBe(422);
    expect((caught as MobileApiError).fields?.text).toBeTruthy();
  });

  it("replays the same key + body without rewriting", () => {
    const current = getWelcomeForMobile();
    const key = randomUUID();
    const input: WelcomePutInput = {
      baseHash: current.baseHash,
      template: "banner",
      content: content({ heading: "Replay me" }),
    };
    const first = put(input, key);
    expect(first.status).toBe(200);
    expect(first.replayed).toBe(false);
    const stampAfterFirst = getWelcomeState().updatedAt;
    const second = put(input, key);
    expect(second.status).toBe(200);
    expect(second.replayed).toBe(true);
    expect(second.payload).toEqual(first.payload);
    expect(getWelcomeState().updatedAt).toBe(stampAfterFirst);
  });

  it("conflicts when the same key carries a different body", () => {
    const current = getWelcomeForMobile();
    const key = randomUUID();
    put(
      { baseHash: current.baseHash, template: "banner", content: content({ heading: "One" }) },
      key
    );
    let caught: unknown = null;
    try {
      put(
        { baseHash: current.baseHash, template: "banner", content: content({ heading: "Two" }) },
        key
      );
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(MobileApiError);
    expect((caught as MobileApiError).code).toBe("idempotency_conflict");
  });
});
