/**
 * Settings normalization (settings surface, 2026-11-30): caps,
 * text cleanup, palette derivation, and social-link
 * canonicalization for the phone settings API. The desktop form
 * has no caps at all; these are the phone's guardrails. All
 * current prod values are fixed points (normalize(x) === x), so
 * a no-op save never rewrites a row.
 *
 * Pure — safe to import from client components (the editors use
 * the caps and palette derivation for display).
 */

import { PALETTES, getPalette, type Palette } from "@/lib/theme/palettes";
import { codePointLength } from "@/lib/welcome";

export const SETTINGS_CAPS = {
  site_name: 40,
  tagline: 140,
  footer_text: 200,
  social: 200,
  portal_install_label: 60,
  admin_email: 200,
} as const;

export type NormalizeResult =
  | { ok: true; value: string }
  | { ok: false; error: string };

const CONTROL_RE = /\p{Cc}/u;
const LINE_SEP_RE = /[\u2028\u2029]/;

/**
 * One-line settings text: NFC, trim, collapse whitespace runs,
 * reject line separators and other control characters, cap by
 * code points. Never truncates — over-cap is an error.
 */
export function normalizeSettingsText(
  raw: string,
  opts: { cap: number; required?: boolean; label: string }
): NormalizeResult {
  if (LINE_SEP_RE.test(raw)) {
    return { ok: false, error: "That has a character we can't use." };
  }
  const value = raw.normalize("NFC").replace(/\s+/g, " ").trim();
  if (CONTROL_RE.test(value)) {
    return { ok: false, error: "That has a character we can't use." };
  }
  if (opts.required && value === "") {
    return { ok: false, error: opts.label };
  }
  if (codePointLength(value) > opts.cap) {
    return { ok: false, error: `Keep it under ${opts.cap} characters.` };
  }
  return { ok: true, value };
}

export function normalizeSiteName(raw: string): NormalizeResult {
  return normalizeSettingsText(raw, {
    cap: SETTINGS_CAPS.site_name,
    required: true,
    label: "Your site needs a name.",
  });
}

export function normalizeTagline(raw: string): NormalizeResult {
  return normalizeSettingsText(raw, {
    cap: SETTINGS_CAPS.tagline,
    label: "",
  });
}

export function normalizeFooterText(raw: string): NormalizeResult {
  return normalizeSettingsText(raw, {
    cap: SETTINGS_CAPS.footer_text,
    label: "",
  });
}

/**
 * The offline save button label on client portals (plain setting,
 * not wording — per-portal offline PWA, 2026-12-01). Plain text:
 * NFC/trim/whitespace-collapse only, so ordinary wording passes
 * through untouched.
 */
const ADMIN_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * The admin email (parity fix slice G, 2026-12-01): same check as
 * the desktop settings form — empty is allowed (notices simply
 * have nowhere to go), anything else must look like an email.
 */
export function normalizeAdminEmail(raw: string): NormalizeResult {
  const value = raw.normalize("NFC").trim();
  if (value === "") return { ok: true, value };
  if (codePointLength(value) > SETTINGS_CAPS.admin_email) {
    return { ok: false, error: `Keep it under ${SETTINGS_CAPS.admin_email} characters.` };
  }
  if (!ADMIN_EMAIL_RE.test(value)) {
    return { ok: false, error: "That email address doesn't look right." };
  }
  return { ok: true, value };
}

export function normalizePortalInstallLabel(raw: string): NormalizeResult {
  return normalizeSettingsText(raw, {
    cap: SETTINGS_CAPS.portal_install_label,
    required: true,
    label: "Give the button a label.",
  });
}

// ---------------------------------------------------------------------
// Colours: the phone picks a palette by name; hex never crosses
// the wire. Stored hexes that match no palette read as "custom".
// ---------------------------------------------------------------------

const HEX_RE = /^#[0-9a-fA-F]{6}$/;

export function isValidHex(value: string | null | undefined): boolean {
  return typeof value === "string" && HEX_RE.test(value);
}

/** The palette a stored hex pair belongs to, or "custom". */
export function derivePalette(
  primary: string | null | undefined,
  accent: string | null | undefined
): string {
  if (!isValidHex(primary) || !isValidHex(accent)) return "custom";
  const match = PALETTES.find(
    (p) =>
      p.primary.toLowerCase() === primary!.toLowerCase() &&
      p.accent.toLowerCase() === accent!.toLowerCase()
  );
  return match ? match.name : "custom";
}

/**
 * Canonical stored form for a hex colour: lowercase, matching
 * what <input type="color"> returns. Palette constants are
 * mixed-case; storing them verbatim let a desktop settings save
 * flip the case of a phone-picked colour and spuriously 409 the
 * phone (bug-hunt pass2 R4). Non-hex values pass through
 * byte-exact.
 */
export function normalizeHexColor(value: string): string {
  return HEX_RE.test(value) ? value.toLowerCase() : value;
}

/** Settings keys whose values are hex colours. */
export const COLOR_SETTING_KEYS: ReadonlySet<string> = new Set([
  "primary_color",
  "accent_color",
  "secondary_color",
]);

/**
 * The value to store for a settings key: colour keys are
 * canonicalized to lowercase hex, everything else is byte-exact.
 * Applied at every settings write path (desktop form, phone
 * groups, setup) so stored colours have one case.
 */
export function normalizeSettingValue(key: string, value: string): string {
  return COLOR_SETTING_KEYS.has(key) ? normalizeHexColor(value) : value;
}

/** Hexes for a palette name (case-insensitive), or null. Canonical lowercase. */
export function paletteHexes(name: string): { primary: string; accent: string } | null {
  const palette: Palette | null = getPalette(name);
  return palette
    ? { primary: normalizeHexColor(palette.primary), accent: normalizeHexColor(palette.accent) }
    : null;
}

/** Case-insensitive hex equality (prod stores lowercase). */
export function hexEqual(a: string | null | undefined, b: string | null | undefined): boolean {
  return (a ?? "").toLowerCase() === (b ?? "").toLowerCase();
}

// ---------------------------------------------------------------------
// Social links: accept a handle, an @handle, or a pasted URL;
// store one canonical https profile URL. Content URLs (posts,
// reels, videos) are rejected — these are profile links.
// ---------------------------------------------------------------------

export type SocialPlatform = "instagram" | "youtube" | "tiktok" | "facebook";

const HANDLE_PATTERNS: Record<SocialPlatform, RegExp> = {
  instagram: /^[A-Za-z0-9._]{1,30}$/,
  youtube: /^[A-Za-z0-9._-]{3,30}$/,
  tiktok: /^[A-Za-z0-9._]{2,24}$/,
  facebook: /^[A-Za-z0-9.]{5,50}$/,
};

const PLATFORM_HOSTS: Record<SocialPlatform, string[]> = {
  instagram: ["instagram.com", "www.instagram.com"],
  youtube: ["youtube.com", "www.youtube.com", "m.youtube.com"],
  tiktok: ["tiktok.com", "www.tiktok.com", "m.tiktok.com"],
  facebook: ["facebook.com", "www.facebook.com", "m.facebook.com", "fb.com"],
};

const PLATFORM_LABELS: Record<SocialPlatform, string> = {
  instagram: "That doesn't look like an Instagram link.",
  youtube: "That doesn't look like a YouTube link.",
  tiktok: "That doesn't look like a TikTok link.",
  facebook: "That doesn't look like a Facebook link.",
};

/** Facebook path segments that are site pages, never usernames. */
const FACEBOOK_RESERVED = new Set([
  "profile.php", "pages", "groups", "watch", "events", "marketplace",
  "login", "help", "settings", "notifications", "messages", "friends",
  "photo", "photos", "videos", "reel", "reels", "stories", "sharer",
  "dialog", "plugins", "ads", "business", "gaming", "fundraisers",
  "jobs", "offers", "saved", "memories", "people", "public", "search",
  "home.php", "index.php",
]);

function isValidHandle(platform: SocialPlatform, handle: string): boolean {
  if (!HANDLE_PATTERNS[platform].test(handle)) return false;
  // TikTok usernames can't end with a period.
  if (platform === "tiktok" && handle.endsWith(".")) return false;
  return true;
}

function canonicalFor(platform: SocialPlatform, path: string): string {
  switch (platform) {
    case "instagram":
      return `https://www.instagram.com${path}`;
    case "youtube":
      return `https://youtube.com${path}`;
    case "tiktok":
      return `https://www.tiktok.com${path}`;
    case "facebook":
      return `https://www.facebook.com${path}`;
  }
}

function validateProfilePath(
  platform: SocialPlatform,
  path: string
): NormalizeResult {
  const label = PLATFORM_LABELS[platform];
  const clean = path.replace(/\/+$/, "");
  const segments = clean.split("/").filter((s) => s !== "");

  if (platform === "instagram") {
    // Profile only: exactly one segment, a valid handle. This
    // rejects /p/, /reel/, /stories/, /explore/ and friends.
    if (segments.length !== 1 || !HANDLE_PATTERNS.instagram.test(segments[0])) {
      return { ok: false, error: label };
    }
    return { ok: true, value: canonicalFor(platform, `/${segments[0]}`) };
  }

  if (platform === "tiktok") {
    // Profile only: /@handle. This rejects /video/, /tag/, etc.
    if (segments.length !== 1 || !segments[0].startsWith("@")) {
      return { ok: false, error: label };
    }
    const handle = segments[0].slice(1);
    if (!isValidHandle(platform, handle)) return { ok: false, error: label };
    return { ok: true, value: canonicalFor(platform, `/@${handle}`) };
  }

  if (platform === "facebook") {
    // Profile/page only: one segment, a valid username, never a
    // reserved site path (profile.php, groups, watch, …).
    if (segments.length !== 1) return { ok: false, error: label };
    if (FACEBOOK_RESERVED.has(segments[0].toLowerCase())) {
      return { ok: false, error: label };
    }
    if (!isValidHandle(platform, segments[0])) return { ok: false, error: label };
    return { ok: true, value: canonicalFor(platform, `/${segments[0]}`) };
  }

  // YouTube: /@handle, /channel/UC…, /c/name, /user/name.
  if (segments.length === 1 && segments[0].startsWith("@")) {
    const handle = segments[0].slice(1);
    if (!HANDLE_PATTERNS.youtube.test(handle)) return { ok: false, error: label };
    return { ok: true, value: canonicalFor(platform, `/@${handle}`) };
  }
  if (segments.length === 2 && segments[0] === "channel") {
    if (!/^UC[A-Za-z0-9_-]{22}$/.test(segments[1])) return { ok: false, error: label };
    return { ok: true, value: canonicalFor(platform, `/channel/${segments[1]}`) };
  }
  if (
    segments.length === 2 &&
    (segments[0] === "c" || segments[0] === "user") &&
    HANDLE_PATTERNS.youtube.test(segments[1])
  ) {
    return {
      ok: true,
      value: canonicalFor(platform, `/${segments[0]}/${segments[1]}`),
    };
  }
  return { ok: false, error: label };
}

export function normalizeSocialUrl(
  platform: SocialPlatform,
  raw: string
): NormalizeResult {
  const label = PLATFORM_LABELS[platform];
  const trimmed = raw.trim();
  if (trimmed === "") return { ok: true, value: "" };
  if (codePointLength(trimmed) > SETTINGS_CAPS.social) {
    return { ok: false, error: `Keep it under ${SETTINGS_CAPS.social} characters.` };
  }
  if (/\s/.test(trimmed) || CONTROL_RE.test(trimmed)) {
    return { ok: false, error: label };
  }

  // Handle form: "@name" or a bare "name". A value is only
  // treated as a URL when it carries a path or starts with a
  // platform host — Instagram handles may contain dots, so a
  // dotted handle must not be mistaken for a host.
  const lower = trimmed.toLowerCase();
  const looksLikeUrl =
    trimmed.includes("/") ||
    PLATFORM_HOSTS[platform].some(
      (host) => lower === host || lower.startsWith(`${host}.`)
    ) ||
    lower.startsWith("youtu.be");
  if (!looksLikeUrl) {
    const handle = trimmed.startsWith("@") ? trimmed.slice(1) : trimmed;
    if (!isValidHandle(platform, handle)) return { ok: false, error: label };
    if (platform === "facebook" && FACEBOOK_RESERVED.has(handle.toLowerCase())) {
      return { ok: false, error: label };
    }
    const path =
      platform === "instagram" || platform === "facebook" ? `/${handle}` : `/@${handle}`;
    return { ok: true, value: canonicalFor(platform, path) };
  }

  // URL form: full URL, or host/path without a scheme.
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return { ok: false, error: label };
  }
  if (url.username || url.password) return { ok: false, error: label };
  if (!PLATFORM_HOSTS[platform].includes(url.hostname.toLowerCase())) {
    return { ok: false, error: label };
  }
  // Query and fragment are dropped by construction: only the
  // path is carried into the canonical form.
  return validateProfilePath(platform, url.pathname);
}
