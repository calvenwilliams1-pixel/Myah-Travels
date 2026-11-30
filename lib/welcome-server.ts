import { createHash } from "crypto";
import fs from "fs";
import path from "path";
import { eq, like, or } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  contentLibrary,
  itinerarySegments,
  itineraryStays,
  media,
  portalItems,
  settings,
} from "@/drizzle/schema";
import { photoBasePath } from "@/lib/itinerary-photos-shared";
import {
  normalizeWelcomeContent,
  parseWelcomeTemplateId,
  resolveWelcomeContent,
  validateWelcomeContent,
  welcomePhotoLargeSrc,
  type WelcomeContent,
  type WelcomeTemplateId,
} from "@/lib/welcome";

/**
 * Server-side welcome core (welcome editor, 2026-11-30): the one
 * save path shared by the desktop Server Action and /api/m/welcome,
 * the baseHash concurrency guard, the public-settings-file check
 * that lets anonymous visitors load the hero photo, and the
 * photo-reference allowlist that keeps portal-private photos off
 * the public homepage. Pure helpers live in lib/welcome.ts (the
 * desktop form is a client component and imports from there).
 */

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Exec = typeof db | Tx;

const UPLOADS_DIR =
  process.env.UPLOADS_DIR || path.join(process.cwd(), "data", "uploads");

export class WelcomeValidationError extends Error {
  constructor(public fields: Partial<Record<keyof WelcomeContent, string>>) {
    super("Some of the welcome needs a fix.");
  }
}

export interface WelcomeState {
  template: WelcomeTemplateId;
  content: WelcomeContent;
  baseHash: string;
  updatedAt: string | null;
}

function normalizeTimestamp(raw: string | null | undefined): string | null {
  if (!raw) return null;
  // SQLite CURRENT_TIMESTAMP ("YYYY-MM-DD HH:MM:SS", UTC) vs the ISO
  // strings setSetting writes — normalize so max() compares cleanly.
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(raw)) {
    return `${raw.replace(" ", "T")}Z`;
  }
  return raw;
}

function readWelcomeRows(exec: Exec): {
  templateRaw: string | null;
  contentRaw: string | null;
  updatedAt: string | null;
} {
  const rows = exec
    .select()
    .from(settings)
    .where(or(eq(settings.key, "welcome_template"), eq(settings.key, "welcome_content")))
    .all();
  let templateRaw: string | null = null;
  let contentRaw: string | null = null;
  let updatedAt: string | null = null;
  for (const row of rows) {
    if (row.key === "welcome_template") templateRaw = row.value;
    if (row.key === "welcome_content") contentRaw = row.value;
    const ts = normalizeTimestamp(row.updatedAt);
    if (ts && (!updatedAt || ts > updatedAt)) updatedAt = ts;
  }
  return { templateRaw, contentRaw, updatedAt };
}

/** sha256 over the canonical normalized welcome document. */
export function welcomeBaseHash(
  template: WelcomeTemplateId,
  content: WelcomeContent
): string {
  const canonical = JSON.stringify([
    template,
    content.photo,
    content.heading,
    content.text,
    content.buttonLabel,
    content.buttonHref,
  ]);
  return createHash("sha256").update(canonical).digest("hex");
}

export function getWelcomeState(exec: Exec = db): WelcomeState {
  const { templateRaw, contentRaw, updatedAt } = readWelcomeRows(exec);
  const template = parseWelcomeTemplateId(templateRaw);
  const content = normalizeWelcomeContent(resolveWelcomeContent(contentRaw));
  return { template, content, baseHash: welcomeBaseHash(template, content), updatedAt };
}

/** Write both welcome keys through an executor (db or tx). Returns the stamp. */
export function writeWelcomeSettings(
  exec: Exec,
  template: WelcomeTemplateId,
  content: WelcomeContent
): string {
  const now = new Date().toISOString();
  const values: Record<string, string> = {
    welcome_template: template,
    welcome_content: JSON.stringify(content),
  };
  for (const [key, value] of Object.entries(values)) {
    exec
      .insert(settings)
      .values({ key, value, updatedAt: now })
      .onConflictDoUpdate({
        target: settings.key,
        set: { value, updatedAt: now },
      })
      .run();
  }
  return now;
}

/**
 * The shared save: normalize, validate (field errors, never
 * truncate), write both keys in one transaction.
 */
export function saveWelcome(input: {
  template: WelcomeTemplateId;
  content: WelcomeContent;
}): { baseHash: string; updatedAt: string } {
  const template = parseWelcomeTemplateId(input.template);
  const content = normalizeWelcomeContent(input.content);
  const fields = validateWelcomeContent(content);
  if (Object.keys(fields).length > 0) throw new WelcomeValidationError(fields);
  const updatedAt = db.transaction((tx) => writeWelcomeSettings(tx, template, content));
  return { baseHash: welcomeBaseHash(template, content), updatedAt };
}

/**
 * The hero photo URL for public rendering: itinerary photos get
 * their 2400px variant when it exists on disk (photos processed
 * before the variant landed keep the 1600px file).
 */
export function resolveWelcomePhotoSrc(photo: string): string {
  const large = welcomePhotoLargeSrc(photo);
  if (large === photo) return photo;
  const rel = large.replace(/^\/api\/uploads\//, "");
  return fs.existsSync(path.join(UPLOADS_DIR, rel)) ? large : photo;
}

// ---------------------------------------------------------------------
// Public settings files (Auth-3 fix). A file referenced by a public
// settings value is public by definition — the homepage hero is
// served to anonymous visitors, so its photo must be too. The
// registry is table-driven so the settings surface can add the
// logo later. NO cache: replacing the photo makes the old file
// private immediately.
// ---------------------------------------------------------------------

export const PUBLIC_SETTING_FILE_REFS: {
  key: string;
  pick: (parsed: unknown) => string | null;
}[] = [
  {
    key: "welcome_content",
    pick: (parsed) => {
      if (parsed && typeof parsed === "object") {
        const photo = (parsed as Record<string, unknown>).photo;
        return typeof photo === "string" && photo !== "" ? photo : null;
      }
      return null;
    },
  },
];

/**
 * A stored settings file value ("/api/uploads/<rel>") as a
 * normalized uploads-relative path, base-normalized for itinerary
 * photo variants. Null when the value isn't an uploads path or
 * looks unsafe — the check fails closed.
 */
function normalizeSettingsFileRef(stored: string): string | null {
  const prefix = "/api/uploads/";
  if (!stored.startsWith(prefix)) return null;
  const rel = stored.slice(prefix.length);
  if (rel === "" || rel.includes("..") || rel.includes("\\") || rel.startsWith("/")) {
    return null;
  }
  return rel.startsWith("itinerary-photos/") ? photoBasePath(rel) : rel;
}

/**
 * Is this uploads-relative path the file a public setting currently
 * points at? Exact match after normalization (itinerary variants
 * of the current hero count as the hero). Malformed settings JSON
 * fails closed.
 */
export async function isPublicSettingsFile(normalizedPath: string): Promise<boolean> {
  if (
    normalizedPath === "" ||
    normalizedPath.includes("..") ||
    normalizedPath.includes("\\") ||
    normalizedPath.startsWith("/")
  ) {
    return false;
  }
  const requested = normalizedPath.startsWith("itinerary-photos/")
    ? photoBasePath(normalizedPath)
    : normalizedPath;
  for (const ref of PUBLIC_SETTING_FILE_REFS) {
    // Direct PK read (not lib/settings getSetting — this module
    // must stay importable outside the RSC runtime).
    const row = db
      .select({ value: settings.value })
      .from(settings)
      .where(eq(settings.key, ref.key))
      .get();
    const raw = row?.value ?? null;
    if (!raw) continue;
    let picked: string | null = null;
    try {
      picked = ref.pick(JSON.parse(raw));
    } catch {
      continue; // malformed JSON fails closed
    }
    if (!picked) continue;
    const rel = normalizeSettingsFileRef(picked);
    if (rel !== null && rel === requested) return true;
  }
  return false;
}

// ---------------------------------------------------------------------
// Photo-reference allowlist (phone PUT). The welcome photo becomes
// public the moment it is saved, so it must never be a photo that
// belongs to a client portal (segment/stay photo, wall file).
// Static /images assets and unreferenced media rows are fine.
// ---------------------------------------------------------------------

function referencedBySuffix(rows: { filePath: string | null }[], base: string, rel: string): boolean {
  for (const row of rows) {
    if (!row.filePath) continue;
    const stored = row.filePath.startsWith("/api/uploads/")
      ? row.filePath.slice("/api/uploads/".length)
      : row.filePath;
    const storedBase = stored.startsWith("itinerary-photos/")
      ? photoBasePath(stored)
      : stored;
    if (storedBase === base || stored === rel) return true;
  }
  return false;
}

export async function isWelcomePhotoAllowed(photo: string): Promise<boolean> {
  if (photo === "") return true;
  if (photo.startsWith("/images/")) {
    return !photo.includes("..") && !photo.includes("\\");
  }
  const prefix = "/api/uploads/";
  if (!photo.startsWith(prefix)) return false;
  const rel = photo.slice(prefix.length);
  if (rel === "" || rel.includes("..") || rel.includes("\\") || rel.startsWith("/")) {
    return false;
  }
  const base = rel.startsWith("itinerary-photos/") ? photoBasePath(rel) : rel;

  const mediaRow = await db
    .select({ id: media.id })
    .from(media)
    .where(eq(media.filePath, base))
    .limit(1);
  if (mediaRow.length === 0) return false;

  const [segHit, stayHit] = await Promise.all([
    db
      .select({ id: itinerarySegments.id })
      .from(itinerarySegments)
      .where(eq(itinerarySegments.imagePath, base))
      .limit(1),
    db
      .select({ id: itineraryStays.id })
      .from(itineraryStays)
      .where(eq(itineraryStays.imagePath, base))
      .limit(1),
  ]);
  if (segHit.length > 0 || stayHit.length > 0) return false;

  const basename = base.split("/").pop() ?? base;
  const [itemRows, libraryRows] = await Promise.all([
    db
      .select({ filePath: portalItems.filePath })
      .from(portalItems)
      .where(like(portalItems.filePath, `%${basename}`)),
    db
      .select({ filePath: contentLibrary.filePath })
      .from(contentLibrary)
      .where(like(contentLibrary.filePath, `%${basename}`)),
  ]);
  if (referencedBySuffix(itemRows, base, rel)) return false;
  if (referencedBySuffix(libraryRows, base, rel)) return false;
  return true;
}
