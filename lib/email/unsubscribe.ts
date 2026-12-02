import { createHmac, timingSafeEqual } from "crypto";
import { and, isNull, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { portalMembers } from "@/drizzle/schema";

// Self-serve unsubscribe for global announcement emails (bug hunt B2,
// 2026-12-02: the footer link pointed at /unsubscribe, which did not
// exist). Each announcement email carries a per-recipient token:
//
//   v1.<base64url(email)>.<base64url(HMAC-SHA256)>
//
// The HMAC is keyed with CRON_SECRET, the server secret the app already
// requires (the cron routes authenticate with it), so no new env var is
// introduced. If that secret ever rotates, links in already-sent emails
// stop verifying and /unsubscribe falls back to its friendly "use the
// link from your email" page instead of erroring.
//
// The token names an email address, not one membership row: a traveller
// on three trips has three portal_members rows, and the announcement
// senders dedupe by email, so the opt-out must cover every row with
// that address or the next announcement would still reach them through
// another trip's membership.

const TOKEN_VERSION = "v1";

function secret(): string | null {
  const s = process.env.CRON_SECRET;
  return s && s.length > 0 ? s : null;
}

function sign(emailLower: string, key: string): Buffer {
  return createHmac("sha256", key)
    .update(`unsubscribe:${TOKEN_VERSION}:${emailLower}`)
    .digest();
}

/**
 * Token for one recipient's unsubscribe link. Null when no signing
 * secret is configured (callers then fall back to the bare link, which
 * the page still handles gracefully).
 */
export function createUnsubscribeToken(email: string): string | null {
  const key = secret();
  if (!key) return null;
  const emailLower = email.trim().toLowerCase();
  if (!emailLower) return null;
  const payload = Buffer.from(emailLower, "utf8").toString("base64url");
  const mac = sign(emailLower, key).toString("base64url");
  return `${TOKEN_VERSION}.${payload}.${mac}`;
}

/**
 * The email address a token was issued for, or null when the token is
 * missing, malformed, or forged. Never throws.
 */
export function verifyUnsubscribeToken(
  token: string | null | undefined
): string | null {
  const key = secret();
  if (!key || !token) return null;
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== TOKEN_VERSION) return null;
  const emailLower = Buffer.from(parts[1], "base64url").toString("utf8");
  // Tokens are only ever issued for the trimmed, lowercased address.
  if (!emailLower || emailLower !== emailLower.trim().toLowerCase()) {
    return null;
  }
  const given = Buffer.from(parts[2], "base64url");
  const expected = sign(emailLower, key);
  if (given.length !== expected.length) return null;
  if (!timingSafeEqual(given, expected)) return null;
  return emailLower;
}

/** The unsubscribe link for one recipient, tokened when possible. */
export function unsubscribeUrlFor(email: string): string {
  const base = process.env.SITE_URL || "http://localhost:3000";
  const token = createUnsubscribeToken(email);
  return token ? `${base}/unsubscribe?token=${token}` : `${base}/unsubscribe`;
}

/**
 * Set the global-announcement opt-out for every live membership row
 * with this email address (case-insensitive). Idempotent.
 */
export async function setGlobalAnnouncementOptOut(
  email: string,
  optOut: boolean
): Promise<void> {
  const emailLower = email.trim().toLowerCase();
  if (!emailLower) return;
  await db
    .update(portalMembers)
    .set({ optOutGlobalAnnouncement: optOut })
    .where(
      and(
        sql`lower(${portalMembers.email}) = ${emailLower}`,
        isNull(portalMembers.deletedAt)
      )
    );
}
