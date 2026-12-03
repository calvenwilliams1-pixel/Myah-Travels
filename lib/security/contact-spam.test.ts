import { describe, it, expect } from "vitest";
import {
  contactFormSpamReason,
  CONTACT_FORM_MIN_FILL_MS,
  CONTACT_HONEYPOT_FIELD,
  CONTACT_FORM_STARTED_FIELD,
} from "./contact-spam";

// Risky fix #59 (pass4-uploads R9): the public contact form had no
// honeypot or timing check, so distributed/slow-drip spam created
// clients rows and queued a notification email per submission. The
// pure check below is what the server action uses to silently drop
// bot-like submissions. It must fail OPEN on anything ambiguous —
// losing a real client inquiry is worse than a spam row.

const NOW = 1_800_000_000_000;

describe("contactFormSpamReason — honeypot", () => {
  it("flags a filled honeypot", () => {
    expect(
      contactFormSpamReason({ honeypot: "https://spam.example.com", formStartedAt: NOW - 60_000 }, NOW)
    ).toBe("honeypot");
  });

  it("flags a filled honeypot even with a human-paced timestamp", () => {
    expect(
      contactFormSpamReason({ honeypot: "x", formStartedAt: NOW - 3_600_000 }, NOW)
    ).toBe("honeypot");
  });

  it("treats empty / whitespace-only honeypot as human", () => {
    expect(contactFormSpamReason({ honeypot: "", formStartedAt: NOW - 60_000 }, NOW)).toBeNull();
    expect(contactFormSpamReason({ honeypot: "   ", formStartedAt: NOW - 60_000 }, NOW)).toBeNull();
    expect(contactFormSpamReason({ honeypot: null, formStartedAt: NOW - 60_000 }, NOW)).toBeNull();
    expect(contactFormSpamReason({ formStartedAt: NOW - 60_000 }, NOW)).toBeNull();
  });
});

describe("contactFormSpamReason — timing", () => {
  it("flags a submission faster than the minimum fill time", () => {
    expect(contactFormSpamReason({ honeypot: "", formStartedAt: NOW }, NOW)).toBe("too-fast");
    expect(
      contactFormSpamReason({ honeypot: "", formStartedAt: NOW - (CONTACT_FORM_MIN_FILL_MS - 1) }, NOW)
    ).toBe("too-fast");
  });

  it("accepts a submission at or after the minimum fill time", () => {
    expect(
      contactFormSpamReason({ honeypot: "", formStartedAt: NOW - CONTACT_FORM_MIN_FILL_MS }, NOW)
    ).toBeNull();
    expect(contactFormSpamReason({ honeypot: "", formStartedAt: NOW - 30_000 }, NOW)).toBeNull();
  });

  it("accepts a string timestamp (FormData values are strings)", () => {
    expect(
      contactFormSpamReason({ honeypot: "", formStartedAt: String(NOW - 100) }, NOW)
    ).toBe("too-fast");
    expect(
      contactFormSpamReason({ honeypot: "", formStartedAt: String(NOW - 30_000) }, NOW)
    ).toBeNull();
  });

  it("fails open on missing / invalid / zero timestamps", () => {
    expect(contactFormSpamReason({ honeypot: "" }, NOW)).toBeNull();
    expect(contactFormSpamReason({ honeypot: "", formStartedAt: null }, NOW)).toBeNull();
    expect(contactFormSpamReason({ honeypot: "", formStartedAt: "" }, NOW)).toBeNull();
    expect(contactFormSpamReason({ honeypot: "", formStartedAt: "not-a-number" }, NOW)).toBeNull();
    expect(contactFormSpamReason({ honeypot: "", formStartedAt: 0 }, NOW)).toBeNull();
    expect(contactFormSpamReason({ honeypot: "", formStartedAt: "0" }, NOW)).toBeNull();
  });

  it("fails open when the client clock is ahead of the server (future timestamp)", () => {
    expect(contactFormSpamReason({ honeypot: "", formStartedAt: NOW + 60_000 }, NOW)).toBeNull();
  });

  it("keeps the threshold conservative (2 seconds)", () => {
    expect(CONTACT_FORM_MIN_FILL_MS).toBe(2000);
  });
});

describe("contact form field names", () => {
  it("uses the innocuous names bots like to fill", () => {
    expect(CONTACT_HONEYPOT_FIELD).toBe("website");
    expect(CONTACT_FORM_STARTED_FIELD).toBe("formStartedAt");
  });
});
