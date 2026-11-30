export function clampOpacity(value: string | undefined | null): number {
  const raw = value ?? "1";
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? Math.min(1, Math.max(0, parsed)) : 1;
}

const ALLOWED_BG_HOSTS = (process.env.ALLOWED_BG_HOSTS || "")
  .split(",")
  .map((h) => h.trim())
  .filter(Boolean);

export function sanitizeBackgroundImage(path: string | undefined | null): string {
  if (!path || path.trim() === "") return "";
  
  const trimmed = path.trim();
  const lower = trimmed.toLowerCase();
  
  if (lower.startsWith("javascript:")) return "";
  if (lower.startsWith("data:")) return "";
  if (lower.startsWith("vbscript:")) return "";
  
  if (lower.startsWith("/api/uploads/")) return trimmed;
  
  try {
    const url = new URL(trimmed);
    if ((url.protocol === "http:" || url.protocol === "https:") && ALLOWED_BG_HOSTS.length > 0) {
      return ALLOWED_BG_HOSTS.includes(url.hostname) ? trimmed : "";
    }
    if ((url.protocol === "http:" || url.protocol === "https:") && ALLOWED_BG_HOSTS.length === 0) {
      return trimmed;
    }
  } catch {
    // Not a valid absolute URL
  }
  
  return "";
}

export function hexToRgba(hex: string, alpha: number): string {
  const cleanHex = hex.replace("#", "");
  
  let r: number, g: number, b: number;
  
  if (cleanHex.length === 3) {
    r = parseInt(cleanHex[0] + cleanHex[0], 16);
    g = parseInt(cleanHex[1] + cleanHex[1], 16);
    b = parseInt(cleanHex[2] + cleanHex[2], 16);
  } else if (cleanHex.length === 6) {
    r = parseInt(cleanHex.slice(0, 2), 16);
    g = parseInt(cleanHex.slice(2, 4), 16);
    b = parseInt(cleanHex.slice(4, 6), 16);
  } else {
    return `rgba(255, 255, 255, ${alpha})`;
  }
  
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function validateHexColor(value: string): boolean {
  return /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(value);
}


export function darkenHex(hex: string, factor: number): string {
  const clean = hex.replace('#', '');
  const r = Math.round(parseInt(clean.substring(0, 2), 16) * factor);
  const g = Math.round(parseInt(clean.substring(2, 4), 16) * factor);
  const b = Math.round(parseInt(clean.substring(4, 6), 16) * factor);
  return `#${((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1)}`;
}


export function hexToRgb(hex: string): string {
  const clean = hex.replace(/^#/, "");
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `${r} ${g} ${b}`;
}

/*
 * UI polish pass (2026-11-30) — contrast guard for the owner-chosen
 * brand colour. Her primary could be a pale pastel that fails as
 * white-on-primary button text or as small text on white, so
 * ThemeProvider derives two safe companions:
 *   --color-on-primary   text colour that reads ON a primary fill
 *   --color-primary-text primary darkened until it reads on white
 */

function parseHexChannels(hex: string): [number, number, number] | null {
  const clean = hex.replace(/^#/, "");
  if (clean.length === 3) {
    return [
      parseInt(clean[0] + clean[0], 16),
      parseInt(clean[1] + clean[1], 16),
      parseInt(clean[2] + clean[2], 16),
    ];
  }
  if (clean.length === 6) {
    return [
      parseInt(clean.slice(0, 2), 16),
      parseInt(clean.slice(2, 4), 16),
      parseInt(clean.slice(4, 6), 16),
    ];
  }
  return null;
}

/** WCAG relative luminance of a hex colour (0 = black, 1 = white). */
export function relativeLuminance(hex: string): number {
  const channels = parseHexChannels(hex);
  if (!channels) return 0;
  const [r, g, b] = channels.map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio between two hex colours (1–21). */
export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const [hi, lo] = la >= lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}

/** Text colour that reads on a fill of `hex`: white or near-black. */
export function onColorFor(hex: string): string {
  return contrastRatio(hex, "#ffffff") >= contrastRatio(hex, "#18181b")
    ? "#ffffff"
    : "#18181b";
}

/**
 * `hex` darkened in small steps until it reaches `target` contrast
 * against white (for using the brand colour as text on white).
 * Falls back to near-black if even heavy darkening can't get there
 * (e.g. pure yellow) — unreadable text is never shipped.
 */
export function darkenForTextOnWhite(hex: string, target = 4.5): string {
  if (!parseHexChannels(hex)) return "#18181b";
  let current = hex;
  for (let i = 0; i < 24; i++) {
    if (contrastRatio(current, "#ffffff") >= target) return current;
    current = darkenHex(current, 0.92);
  }
  return contrastRatio(current, "#ffffff") >= target ? current : "#18181b";
}

/*
 * Site-settings helpers (settings surface, 2026-11-30).
 */

/**
 * The header logo's <img src> from the stored `logo_path` setting.
 * The setting accepts several shapes (the phone stores the full
 * "/api/uploads/…" form; a desktop-pasted media path is bare
 * "general/…", and old help text used "/uploads/…"), so resolve
 * all of them to a browser-ready URL. Anything unusable resolves
 * to "" and the header falls back to the site-name text.
 */
export function resolveLogoSrc(logoPath: string | undefined | null): string {
  if (!logoPath) return "";
  const trimmed = logoPath.trim();
  if (trimmed === "") return "";
  if (trimmed.startsWith("/api/uploads/")) return trimmed;
  if (trimmed.startsWith("/uploads/")) return `/api${trimmed}`;
  if (trimmed.startsWith("/images/")) return trimmed;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (
    trimmed.includes("..") ||
    trimmed.includes("\\") ||
    trimmed.includes(":") ||
    trimmed.startsWith("/")
  ) {
    return "";
  }
  // Bare uploads-relative path, e.g. "general/1234-logo.webp".
  return `/api/uploads/${trimmed}`;
}

/**
 * A stored link value safe to render as an href, or "" when it
 * isn't a plain http(s) URL. The desktop settings form accepts
 * anything; the public site must never render a javascript: (or
 * data:) value as a link.
 */
export function safeHttpUrl(value: string | undefined | null): string {
  const trimmed = (value ?? "").trim();
  return /^https?:\/\//i.test(trimmed) ? trimmed : "";
}
