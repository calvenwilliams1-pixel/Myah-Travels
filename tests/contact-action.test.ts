import { describe, it, expect, afterAll, vi } from "vitest";
import { like } from "drizzle-orm";

// Risky fix #59 (pass4-uploads R9): bot-like contact submissions
// (honeypot filled, or implausibly fast) must be silently dropped —
// same success response as a real submission, but NO clients row and
// NO queued notification email. A normal human-paced submission must
// behave exactly as before (row + queued email).
//
// Runs against the local dev DB like the other action tests: unique
// marker fixtures per run, swept afterwards. Each case uses its own
// source IP so the 3/hr form rate limit never interferes.

const ipRef = vi.hoisted(() => ({ current: "203.0.113.1" }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-forwarded-for": ipRef.current }),
}));

import { db } from "@/lib/db";
import { clients, emailQueue, activityLog } from "@/drizzle/schema";
import { submitInquiryAction } from "@/app/(public)/contact/actions";

const runId = Date.now().toString(36);
const MARK = `R59T${runId}`;
let ipSeq = 10;

function inquiryForm(overrides: Record<string, string> = {}): FormData {
  const fd = new FormData();
  fd.set("fullName", `${MARK} Person`);
  fd.set("email", `${MARK.toLowerCase()}@example.com`);
  fd.set("destination", "Japan");
  fd.set("website", "");
  fd.set("formStartedAt", String(Date.now() - 30_000));
  for (const [k, v] of Object.entries(overrides)) fd.set(k, v);
  return fd;
}

async function counts() {
  const c = await db.select().from(clients).where(like(clients.fullName, `${MARK}%`));
  const q = await db.select().from(emailQueue).where(like(emailQueue.body, `%${MARK}%`));
  return { clients: c.length, queued: q.length };
}

async function sweep() {
  await db.delete(emailQueue).where(like(emailQueue.body, `%${MARK}%`));
  await db.delete(activityLog).where(like(activityLog.details, `%${MARK}%`));
  await db.delete(clients).where(like(clients.fullName, `${MARK}%`));
}

afterAll(async () => {
  await sweep();
});

describe("submitInquiryAction spam traps (Risky #59)", () => {
  it("honeypot filled → success response, no row, no email queued", async () => {
    ipRef.current = `203.0.113.${ipSeq++}-${runId}`;
    await sweep();
    const result = await submitInquiryAction(
      inquiryForm({ website: "https://spam.example.com" })
    );
    expect(result.error).toBeUndefined();
    expect(result.success).toBe(true);
    expect(await counts()).toEqual({ clients: 0, queued: 0 });
  });

  it("implausibly fast → success response, no row, no email queued", async () => {
    ipRef.current = `203.0.113.${ipSeq++}-${runId}`;
    await sweep();
    const result = await submitInquiryAction(
      inquiryForm({ formStartedAt: String(Date.now()) })
    );
    expect(result.error).toBeUndefined();
    expect(result.success).toBe(true);
    expect(await counts()).toEqual({ clients: 0, queued: 0 });
  });

  it("normal human-paced submission → row + email queued exactly as before", async () => {
    ipRef.current = `203.0.113.${ipSeq++}-${runId}`;
    await sweep();
    const result = await submitInquiryAction(inquiryForm());
    expect(result.error).toBeUndefined();
    expect(result.success).toBe(true);
    expect(result.clientId).toBeGreaterThan(0);
    expect(await counts()).toEqual({ clients: 1, queued: 1 });
    await sweep();
  });

  it("whitespace-only honeypot counts as human", async () => {
    ipRef.current = `203.0.113.${ipSeq++}-${runId}`;
    await sweep();
    const result = await submitInquiryAction(inquiryForm({ website: "   " }));
    expect(result.success).toBe(true);
    expect(await counts()).toEqual({ clients: 1, queued: 1 });
    await sweep();
  });

  it("missing timestamp fails open (row + email queued)", async () => {
    ipRef.current = `203.0.113.${ipSeq++}-${runId}`;
    await sweep();
    const fd = inquiryForm();
    fd.delete("formStartedAt");
    const result = await submitInquiryAction(fd);
    expect(result.success).toBe(true);
    expect(await counts()).toEqual({ clients: 1, queued: 1 });
    await sweep();
  });
});
