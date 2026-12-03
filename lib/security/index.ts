import { NextResponse } from "next/server";
import { z } from "zod";

// ============================================
// RATE LIMITING (IP-based, In-Memory)
// ============================================
// NOTE: This is an in-memory implementation for V1.
// It resets on server restart and doesn't work across multiple processes.
// For a single self-hosted mini PC, this is acceptable.
// Future upgrade: Use SQLite-backed rate limiting if needed.

interface RateLimitEntry {
  count: number;
  resetAt: number;
}

const rateLimitStore = new Map<string, RateLimitEntry>();

/**
 * Client IP for rate limiting (bug hunt R2, 2026-12-01).
 *
 * Trust model, verified live against prod Funnel + preview Serve on
 * 2026-12-01: the app binds 127.0.0.1 only, so the ONLY ingress is
 * Tailscale Serve/Funnel. Tailscale overwrites/prepends X-Forwarded-For
 * with the connection it observed (via Funnel the value is "ip:port" —
 * the source port changes per request, which is why the old code's
 * counters never tripped through Funnel). A client-supplied XFF never
 * survives as the FIRST entry, so the first entry — with any port
 * stripped — is the trustworthy key here. This is the opposite of the
 * generic "appending proxy" assumption; it holds only while Tailscale
 * is the sole ingress. If a different proxy (e.g. Cloudflare Tunnel)
 * is ever put in front, revisit this before trusting XFF again.
 *
 * `cf-connecting-ip` is deliberately NOT trusted: there is no
 * Cloudflare in the path, and the live check proved Funnel passes the
 * header through untouched — rotating it reset every IP limit.
 */
function stripPort(entry: string): string {
  const e = entry.trim();
  if (e.startsWith("[")) {
    // Bracketed IPv6, optionally with :port — "[2001:db8::1]:443".
    const end = e.indexOf("]");
    return end > 0 ? e.slice(1, end) : e;
  }
  const parts = e.split(":");
  // IPv4 with port has exactly one colon and a numeric port. Bare IPv6
  // has several colons and no port to strip.
  if (parts.length === 2 && /^\d+$/.test(parts[1])) return parts[0];
  return e;
}

export function getClientIp(headers: Headers): string {
  const xff = headers.get("x-forwarded-for");
  if (xff) {
    const first = xff.split(",")[0]?.trim();
    if (first) return stripPort(first);
  }
  const realIp = headers.get("x-real-ip")?.trim();
  if (realIp) return stripPort(realIp);
  return "unknown";
}

export function rateLimit(
  ip: string,
  options: {
    maxRequests: number;
    windowSeconds: number;
    prefix: string;
  }
): { success: boolean; remaining: number; resetAt: number } {
  const now = Date.now();
  const windowMs = options.windowSeconds * 1000;
  const key = `${options.prefix}:${ip}`;

  // Lazy cleanup: remove expired entries when encountered
  const entry = rateLimitStore.get(key);
  if (entry && entry.resetAt <= now) {
    rateLimitStore.delete(key);
  }

  const currentEntry = rateLimitStore.get(key);

  if (!currentEntry) {
    rateLimitStore.set(key, {
      count: 1,
      resetAt: now + windowMs,
    });
    return {
      success: true,
      remaining: options.maxRequests - 1,
      resetAt: now + windowMs,
    };
  }

  if (currentEntry.count >= options.maxRequests) {
    return {
      success: false,
      remaining: 0,
      resetAt: currentEntry.resetAt,
    };
  }

  currentEntry.count += 1;
  rateLimitStore.set(key, currentEntry);

  return {
    success: true,
    remaining: options.maxRequests - currentEntry.count,
    resetAt: currentEntry.resetAt,
  };
}

/** Clear one key's counter (e.g. after a successful login). */
export function resetRateLimit(key: string, prefix: string): void {
  rateLimitStore.delete(`${prefix}:${key}`);
}

// Pre-configured rate limiters (each with unique prefix)
export const loginRateLimit = (ip: string) =>
  rateLimit(ip, { maxRequests: 5, windowSeconds: 900, prefix: "login" });

// Per-username login limiter: the backstop against distributed guessing,
// where an attacker rotates IPs so the per-IP limit never trips. Attempts
// against one account accumulate across all source IPs. The budget is
// double the per-IP one, and a successful login clears it (below), so the
// legitimate user only ever brushes it after a run of genuine typos.
export const loginUsernameRateLimit = (username: string) =>
  rateLimit(username.trim().toLowerCase(), {
    maxRequests: 10,
    windowSeconds: 900,
    prefix: "login-user",
  });

/** A proven password clears both login counters for that user + IP. */
export function resetLoginRateLimits(ip: string, username: string): void {
  resetRateLimit(ip, "login");
  resetRateLimit(username.trim().toLowerCase(), "login-user");
}

export const formRateLimit = (ip: string) =>
  rateLimit(ip, { maxRequests: 3, windowSeconds: 3600, prefix: "form" });

// Contact-form spam traps (honeypot + timing) — pure check in
// ./contact-spam so the client form can share the field names.
export {
  CONTACT_HONEYPOT_FIELD,
  CONTACT_FORM_STARTED_FIELD,
  CONTACT_FORM_MIN_FILL_MS,
  contactFormSpamReason,
  type ContactSpamReason,
} from "./contact-spam";

// Scoped per IP + token when a token is known: a household sharing one IP
// (several clients, each with their own link) shouldn't share one budget,
// while brute force against a single link still hits the same limit.
export const magicLinkRateLimit = (ip: string, token?: string) =>
  rateLimit(token ? `${ip}:${token}` : ip, { maxRequests: 5, windowSeconds: 3600, prefix: "magic-link" });

export const apiRateLimit = (ip: string) =>
  rateLimit(ip, { maxRequests: 100, windowSeconds: 60, prefix: "api" });

// ============================================
// INPUT VALIDATION (Zod Schemas)
// ============================================

export const loginSchema = z.object({
  username: z.string().min(3).max(50),
  password: z.string().min(8).max(100),
  totpCode: z.string().length(6).regex(/^\d+$/).optional(),
});

export const clientInquirySchema = z
  .object({
    fullName: z.string().min(1).max(200),
    phone: z.string().max(20).optional().nullable(),
    email: z.string().email().max(200).optional().nullable(),
    howFound: z.string().max(50).optional().nullable(),
    destination: z.string().max(200).optional().nullable(),
    tripDurationDays: z.number().int().min(1).max(365).optional().nullable(),
    departureMonthYear: z.string().max(20).optional().nullable(),
    returnMonthYear: z.string().max(20).optional().nullable(),
    bestTimeToContact: z.string().max(50).optional().nullable(),
    consentToContact: z.boolean().default(false),
    customStatement: z.string().max(5000).optional().nullable(),
  })
  .refine(
    (data) =>
      (data.phone && data.phone.trim().length > 0) ||
      (data.email && data.email.trim().length > 0),
    {
      message: "At least phone or email is required",
      path: ["phone"],
    }
  );

export const portalMemberSchema = z.object({
  email: z.string().email().max(200),
  name: z.string().max(200).optional().nullable(),
});

export const portalNoticeSchema = z.object({
  title: z.string().min(1).max(200),
  content: z.string().min(1).max(10000),
  isPinned: z.boolean().default(false),
  isGlobalAnnouncement: z.boolean().default(false),
});

export const postSchema = z.object({
  title: z.string().min(1).max(300),
  slug: z.string().min(1).max(300).regex(/^[a-z0-9-]+$/),
  content: z.string().min(1),
  excerpt: z.string().max(500).optional().nullable(),
  status: z.enum(["draft", "published", "hidden", "scheduled"]).default("draft"),
  featuredImage: z.string().max(500).optional().nullable(),
  seoTitle: z.string().max(200).optional().nullable(),
  seoDescription: z.string().max(300).optional().nullable(),
});

export const guideSchema = postSchema.extend({
  headerImage: z.string().max(500).optional().nullable(),
  quickReference: z.string().optional().nullable(),
  expiresAt: z.string().optional().nullable(),
});

export const reviewSchema = postSchema.extend({
  reviewType: z.enum(["product", "hotel", "cruise", "resort", "excursion"]),
  ratingOverall: z.number().min(0).max(5).optional().nullable(),
  ratingValue: z.number().min(0).max(5).optional().nullable(),
  ratingQuality: z.number().min(0).max(5).optional().nullable(),
  ratingComfort: z.number().min(0).max(5).optional().nullable(),
  ratingFamily: z.number().min(0).max(5).optional().nullable(),
  pros: z.string().optional().nullable(),
  cons: z.string().optional().nullable(),
  wouldRecommend: z.enum(["yes", "no", "depends"]).optional().nullable(),
  finalVerdict: z.string().max(2000).optional().nullable(),
});

export function validateLogin(input: unknown) {
  return loginSchema.safeParse(input);
}

export function validateClientInquiry(input: unknown) {
  return clientInquirySchema.safeParse(input);
}

export function validatePost(input: unknown) {
  return postSchema.safeParse(input);
}

export const postUpdateSchema = postSchema.omit({ slug: true });
export function validatePostUpdate(input: unknown) {
  return postUpdateSchema.safeParse(input);
}

export function validateGuide(input: unknown) {
  return guideSchema.safeParse(input);
}

export function validateReview(input: unknown) {
  return reviewSchema.safeParse(input);
}

export function validatePortalNotice(input: unknown) {
  return portalNoticeSchema.safeParse(input);
}

export function validatePortalMember(input: unknown) {
  return portalMemberSchema.safeParse(input);
}

// ============================================
// SECURITY HEADERS
// ============================================

export const securityHeaders: Record<string, string> = {
  "X-Frame-Options": "DENY",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "X-DNS-Prefetch-Control": "on",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains; preload",
  "Content-Security-Policy": [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https://img.youtube.com https://*.ytimg.com",
    "font-src 'self' https://fonts.gstatic.com",
    "connect-src 'self' https://fonts.googleapis.com https://challenges.cloudflare.com",
    "frame-src 'self' https://www.youtube.com https://www.instagram.com https://challenges.cloudflare.com",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join("; "),
};

export function applySecurityHeaders(response: NextResponse): NextResponse {
  for (const [key, value] of Object.entries(securityHeaders)) {
    response.headers.set(key, value);
  }
  return response;
}

// ============================================
// HELPER FUNCTIONS
// ============================================

export function sanitizeInput(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#x27;");
}

export function isValidEmail(email: string): boolean {
  const emailSchema = z.string().email();
  return emailSchema.safeParse(email).success;
}

export function isValidPhone(phone: string): boolean {
  const phoneRegex = /^[+]?[\d\s()-]{7,20}$/;
  return phoneRegex.test(phone);
}
