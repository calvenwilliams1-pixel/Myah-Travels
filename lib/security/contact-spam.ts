// Contact-form spam traps (Risky fix #59, pass4-uploads R9).
//
// The public contact form's only defence used to be the 3/hr/IP rate
// limit in lib/security. That stops single-IP floods, but distributed
// or slow-drip spam still created a `clients` row and queued a
// notification email per submission (Gmail SMTP ~100/month budget).
//
// Two cheap, invisible traps close that gap without burdening real
// clients (no CAPTCHA):
// 1. Honeypot — a field named "website" that people never see (the
//    form renders it off-screen, unfocusable, unlabelled). Bots that
//    fill every field they find give themselves away.
// 2. Timing — the form carries the time it was rendered. A submission
//    arriving implausibly fast (under 2 seconds — no human types a
//    name and contact method that quickly) is bot-like.
//
// The check FAILS OPEN on anything ambiguous (missing/invalid/future
// timestamp): losing a real client inquiry is worse than a spam row.
// The server action silently drops flagged submissions with the same
// success response a real submission gets, so bots can't learn the
// trap. The rate limit stays as the backstop.
//
// This module is pure (no imports) so the client form can import the
// field names without pulling server code into the browser bundle.

/** Honeypot input name — innocuous, the kind bots like to fill. */
export const CONTACT_HONEYPOT_FIELD = "website";

/** Hidden input carrying the form's render timestamp (ms since epoch). */
export const CONTACT_FORM_STARTED_FIELD = "formStartedAt";

/** Minimum plausible human fill time. Conservative on purpose. */
export const CONTACT_FORM_MIN_FILL_MS = 2000;

export type ContactSpamReason = "honeypot" | "too-fast";

/**
 * Decide whether a contact submission looks bot-made.
 * Returns the reason, or null for "treat as a real inquiry".
 */
export function contactFormSpamReason(
  input: {
    honeypot?: string | null;
    formStartedAt?: string | number | null;
  },
  now: number = Date.now()
): ContactSpamReason | null {
  if (input.honeypot != null && String(input.honeypot).trim().length > 0) {
    return "honeypot";
  }
  const started =
    typeof input.formStartedAt === "number"
      ? input.formStartedAt
      : Number(input.formStartedAt);
  if (Number.isFinite(started) && started > 0) {
    const elapsed = now - started;
    // elapsed < 0 means the visitor's clock is ahead of the server —
    // ambiguous, so fail open rather than drop a real inquiry.
    if (elapsed >= 0 && elapsed < CONTACT_FORM_MIN_FILL_MS) {
      return "too-fast";
    }
  }
  return null;
}
