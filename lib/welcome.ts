/**
 * Welcome templates (UI style plan, Pass 1b).
 *
 * The homepage welcome section renders one of three designed
 * layouts (banner, overlay, split) filled with the owner's photo
 * and words, stored in the `welcome_content` setting.
 *
 * The freeform canvas welcome that predates the templates was
 * dropped entirely (Cal, 2026-11-24: "anything canvas drop"), code
 * and all. The stored canvas document still sits in the settings
 * table, unread; the words and photo it held were carried into
 * `welcome_content` long before the drop, so nothing was lost.
 *
 * This module stays PURE (no db/crypto/fs): the desktop form is a
 * client component and imports from here. The server-side core
 * (saveWelcome, hashing, public-file checks) lives in
 * lib/welcome-server.ts.
 */

/** Which part of the photo stays in view when it's cropped to fit
 * (focal preset, parity pass 2026-12-01). Curated three-way choice —
 * never a freeform position. */
export type WelcomeFocal = "top" | "center" | "bottom";

export const WELCOME_FOCAL_PRESETS: { id: WelcomeFocal; label: string }[] = [
  { id: "top", label: "Top" },
  { id: "center", label: "Center" },
  { id: "bottom", label: "Bottom" },
];

export function parseWelcomeFocal(raw: unknown): WelcomeFocal {
  return raw === "top" || raw === "bottom" ? raw : "center";
}

export interface WelcomeContent {
  photo: string;
  photoFocal: WelcomeFocal;
  heading: string;
  text: string;
  buttonLabel: string;
  buttonHref: string;
}

export const EMPTY_WELCOME: WelcomeContent = {
  photo: "",
  photoFocal: "center",
  heading: "",
  text: "",
  buttonLabel: "",
  buttonHref: "",
};

export type WelcomeTemplateId = "banner" | "overlay" | "split";

export const WELCOME_TEMPLATES: { id: WelcomeTemplateId; name: string; blurb: string }[] = [
  {
    id: "banner",
    name: "Banner",
    blurb: "Your photo across the top, your words underneath. Closest to how your welcome looks now.",
  },
  {
    id: "overlay",
    name: "Overlay",
    blurb: "Your words right on the photo, like a travel magazine cover.",
  },
  {
    id: "split",
    name: "Split",
    blurb: "Photo on one side, words on the other. Calm and tidy.",
  },
];

/** The welcome fields the owner saved, or blanks when none are saved. */
export function resolveWelcomeContent(storedJson: string | null): WelcomeContent {
  if (storedJson) {
    try {
      const parsed = JSON.parse(storedJson) as Partial<WelcomeContent>;
      return {
        photo: parsed.photo || "",
        photoFocal: parseWelcomeFocal(parsed.photoFocal),
        heading: parsed.heading || "",
        text: parsed.text || "",
        buttonLabel: parsed.buttonLabel || "",
        buttonHref: parsed.buttonHref || "",
      };
    } catch {
      // fall through to blank
    }
  }
  return EMPTY_WELCOME;
}

export function parseWelcomeTemplateId(raw: string | null): WelcomeTemplateId {
  return raw === "overlay" || raw === "split" ? raw : "banner";
}

// ---------------------------------------------------------------------
// Shared validation + normalization (welcome editor, 2026-11-30).
// One validator for the desktop action, the phone API, and render-time
// sanitizing — the desktop's silent truncations are gone.
// ---------------------------------------------------------------------

/** Character caps, counted in code points (an emoji counts once). */
export const WELCOME_CAPS = {
  photo: 500,
  heading: 200,
  text: 1000,
  buttonLabel: 60,
  buttonHref: 300,
} as const;

export function codePointLength(value: string): number {
  return [...value].length;
}

function normalizeField(value: string): string {
  return value.replace(/\r\n/g, "\n").trim();
}

export function normalizeWelcomeContent(content: WelcomeContent): WelcomeContent {
  return {
    photo: normalizeField(content.photo ?? ""),
    photoFocal: parseWelcomeFocal(content.photoFocal),
    heading: normalizeField(content.heading ?? ""),
    text: normalizeField(content.text ?? ""),
    buttonLabel: normalizeField(content.buttonLabel ?? ""),
    buttonHref: normalizeField(content.buttonHref ?? ""),
  };
}

const HREF_MESSAGE =
  "That link doesn't look right. Use a page on your site (like /contact) or a full web address (like https://example.com).";

/**
 * The one button-link rule, shared by every save path and by
 * render-time sanitizing. Internal links start with a single "/"
 * (no "//", no backslash, no control characters, no ":" before the
 * first "/"); external links must parse as http(s) with a host and
 * no embedded credentials. Empty is allowed — the button falls
 * back to /contact when a label is set.
 */
export function validateButtonHref(
  href: string
): { ok: true } | { ok: false; message: string } {
  const value = href.trim();
  if (value === "") return { ok: true };
  if (codePointLength(value) > WELCOME_CAPS.buttonHref) {
    return { ok: false, message: "That web address is too long." };
  }
  for (const ch of value) {
    const code = ch.codePointAt(0) ?? 0;
    if (code < 0x20 || code === 0x7f) return { ok: false, message: HREF_MESSAGE };
  }
  if (value.includes("\\")) return { ok: false, message: HREF_MESSAGE };

  if (value.startsWith("/")) {
    if (value.startsWith("//")) return { ok: false, message: HREF_MESSAGE };
    return { ok: true };
  }

  // External: a ":" before the first "/" means a scheme is present;
  // only http(s) with a real host and no credentials passes. This
  // rejects javascript:, data:, vbscript:, mailto: and bare hosts.
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return { ok: false, message: HREF_MESSAGE };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return { ok: false, message: HREF_MESSAGE };
  }
  if (!url.hostname || url.username || url.password) {
    return { ok: false, message: HREF_MESSAGE };
  }
  return { ok: true };
}

/** Render-time guard: the href if safe, else null (caller falls back). */
export function sanitizeButtonHref(href: string): string | null {
  const value = (href ?? "").trim();
  if (value === "") return null;
  return validateButtonHref(value).ok ? value : null;
}

export function isExternalHref(href: string): boolean {
  return /^https?:\/\//i.test(href.trim());
}

/**
 * Field errors for a (normalized) welcome document; empty object =
 * valid. Never truncates — over-cap text is an error the owner sees.
 */
export function validateWelcomeContent(
  content: WelcomeContent
): Partial<Record<keyof WelcomeContent, string>> {
  const fields: Partial<Record<keyof WelcomeContent, string>> = {};
  if (codePointLength(content.photo) > WELCOME_CAPS.photo) {
    fields.photo = "That photo address is too long.";
  }
  if (codePointLength(content.heading) > WELCOME_CAPS.heading) {
    fields.heading = `Keep the heading under ${WELCOME_CAPS.heading} characters.`;
  }
  if (codePointLength(content.text) > WELCOME_CAPS.text) {
    fields.text = `Keep your words under ${WELCOME_CAPS.text} characters.`;
  }
  if (codePointLength(content.buttonLabel) > WELCOME_CAPS.buttonLabel) {
    fields.buttonLabel = `Keep the button words under ${WELCOME_CAPS.buttonLabel} characters.`;
  }
  const href = validateButtonHref(content.buttonHref);
  if (!href.ok) fields.buttonHref = href.message;
  return fields;
}

/** Curated button destinations for the phone picker. */
export const WELCOME_BUTTON_PRESETS = [
  { id: "contact", label: "Contact me", href: "/contact" },
  { id: "about", label: "About", href: "/about" },
  { id: "posts", label: "Latest posts", href: "/blog" },
] as const;

const ITINERARY_PHOTO_URL_RE =
  /^\/api\/uploads\/itinerary-photos\/[A-Za-z0-9_-]{16,}\.webp$/;

/**
 * The 2400px hero variant URL for an itinerary-photo welcome photo
 * (pure mapping — the server wrapper checks the file exists before
 * using it, so pre-2400 photos keep their 1600px file).
 */
export function welcomePhotoLargeSrc(photo: string): string {
  return ITINERARY_PHOTO_URL_RE.test(photo)
    ? photo.replace(/\.webp$/, "-2400.webp")
    : photo;
}
