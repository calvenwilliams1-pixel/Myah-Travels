import { z } from "zod";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { media } from "@/drizzle/schema";
import { MobileApiError } from "./index";
import {
  isSettingsGroup,
  type SettingsGroup,
} from "@/lib/settings/groups";
import { groupHash } from "@/lib/settings/hash";
import { readGroupRaw, writeGroupSettings } from "@/lib/settings/write";
import {
  derivePalette,
  hexEqual,
  normalizeAdminEmail,
  normalizeFooterText,
  normalizePortalInstallLabel,
  normalizeSiteName,
  normalizeSocialUrl,
  normalizeTagline,
  paletteHexes,
} from "@/lib/settings/normalize";
import { isFontPairingId, resolveFontPairing } from "@/lib/theme/font-pairings";
import { resolveLogoSrc } from "@/lib/theme";

/**
 * Phone settings composites (settings surface, 2026-11-30).
 * Group-scoped GET/PATCH over the settings table: the unit is
 * the concern (identity, colours, fonts, links, logo), guarded
 * by a per-group baseHash. Writes are diff-only (see
 * lib/settings/write.ts) so a phone save can never clobber a
 * desktop value it didn't change.
 */

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export interface MobileSettingsGroup {
  values: Record<string, string | number | null>;
  hash: string;
}

/** The media row behind a stored logo_path, when there is one. */
function logoMediaId(logoPath: string | null): number | null {
  const src = resolveLogoSrc(logoPath);
  if (!src.startsWith("/api/uploads/")) return null;
  const rel = src.slice("/api/uploads/".length);
  const row = db
    .select({ id: media.id })
    .from(media)
    .where(eq(media.filePath, rel))
    .get();
  return row?.id ?? null;
}

/** Raw stored values → the phone's view of a group. */
export function toGroupView(
  group: SettingsGroup,
  raw: Record<string, string | null>
): Record<string, string | number | null> {
  switch (group) {
    case "identity":
      return {
        site_name: raw.site_name ?? "",
        tagline: raw.tagline ?? "",
      };
    case "colours":
      return {
        palette: derivePalette(raw.primary_color, raw.accent_color),
        primary_color: raw.primary_color ?? "",
        accent_color: raw.accent_color ?? "",
      };
    case "fonts":
      return { pairing: resolveFontPairing(raw.font_pairing).id };
    case "links":
      return {
        instagram: raw.instagram_url ?? "",
        youtube: raw.youtube_url ?? "",
        tiktok: raw.tiktok_url ?? "",
        facebook: raw.facebook_url ?? "",
        footer_text: raw.footer_text ?? "",
      };
    case "logo":
      return {
        logo_path: raw.logo_path ?? "",
        mediaId: logoMediaId(raw.logo_path),
      };
    case "portal":
      return {
        // Unset (or blank) reads as the default the wall falls
        // back to, so the editor shows what clients actually see.
        // Keep in step with DEFAULT_SETTINGS.portal_install_label
        // (lib/settings) — imported directly here would drag
        // React's cache() into this module.
        portal_install_label:
          raw.portal_install_label || "Save this trip to your phone",
      };
    case "contact":
      return { admin_email: raw.admin_email ?? "" };
  }
}

export function getSettingsGroupForMobile(group: SettingsGroup): MobileSettingsGroup {
  const raw = readGroupRaw(db, group);
  return { values: toGroupView(group, raw), hash: groupHash(group, raw) };
}

// ---------------------------------------------------------------------
// PATCH bodies (zod .strict() — a stray key is a 400, nothing written)
// ---------------------------------------------------------------------

const baseHash = z.string().min(1);

export const settingsPatchSchemas = {
  identity: z
    .object({
      baseHash,
      site_name: z.string().optional(),
      tagline: z.string().optional(),
    })
    .strict()
    .refine((v) => v.site_name !== undefined || v.tagline !== undefined, {
      message: "Nothing to save.",
    }),
  colours: z.object({ baseHash, palette: z.string().min(1) }).strict(),
  fonts: z.object({ baseHash, pairing: z.string().min(1) }).strict(),
  links: z
    .object({
      baseHash,
      instagram: z.string().optional(),
      youtube: z.string().optional(),
      tiktok: z.string().optional(),
      facebook: z.string().optional(),
      footer_text: z.string().optional(),
    })
    .strict()
    .refine(
      (v) =>
        v.instagram !== undefined ||
        v.youtube !== undefined ||
        v.tiktok !== undefined ||
        v.facebook !== undefined ||
        v.footer_text !== undefined,
      { message: "Nothing to save." }
    ),
  logo: z
    .object({ baseHash, mediaId: z.number().int().positive().nullable() })
    .strict(),
  portal: z
    .object({
      baseHash,
      portal_install_label: z.string().trim().min(1).max(60),
    })
    .strict(),
  contact: z.object({ baseHash, admin_email: z.string().max(200) }).strict(),
} as const;

export type SettingsPatchInput = {
  [G in SettingsGroup]: z.infer<(typeof settingsPatchSchemas)[G]>;
}[SettingsGroup];

export function parseSettingsPatch(
  group: SettingsGroup,
  body: unknown
): SettingsPatchInput {
  const parsed = settingsPatchSchemas[group].safeParse(body);
  if (!parsed.success) {
    const fields: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const key = issue.path[issue.path.length - 1];
      if (typeof key === "string" && !fields[key]) {
        fields[key] = "That doesn't look right.";
      }
    }
    throw new MobileApiError(400, "validation", "Some of that needs a fix.", fields);
  }
  return parsed.data as SettingsPatchInput;
}

function validationError(fields: Record<string, string>): MobileApiError {
  return new MobileApiError(400, "validation", "Some of that needs a fix.", fields);
}

/**
 * Build the normalized write set for a group, validating ONLY
 * the fields the caller sent (an untouched over-cap legacy
 * value never blocks another field's save).
 */
function buildWrites(
  group: SettingsGroup,
  input: SettingsPatchInput,
  raw: Record<string, string | null>,
  resolvedLogoPath: string | undefined
): Record<string, string> {
  const writes: Record<string, string> = {};
  const fields: Record<string, string> = {};

  switch (group) {
    case "identity": {
      const v = input as z.infer<(typeof settingsPatchSchemas)["identity"]>;
      if (v.site_name !== undefined) {
        const r = normalizeSiteName(v.site_name);
        if (!r.ok) fields.site_name = r.error;
        else writes.site_name = r.value;
      }
      if (v.tagline !== undefined) {
        const r = normalizeTagline(v.tagline);
        if (!r.ok) fields.tagline = r.error;
        else writes.tagline = r.value;
      }
      break;
    }
    case "colours": {
      const v = input as z.infer<(typeof settingsPatchSchemas)["colours"]>;
      const hexes = paletteHexes(v.palette);
      if (!hexes) {
        fields.palette = "Pick a colour set.";
        break;
      }
      // Case-insensitive: prod stores lowercase, palettes are
      // mixed-case — picking the palette you're already on is a
      // no-op, never a rewrite.
      if (
        !hexEqual(raw.primary_color, hexes.primary) ||
        !hexEqual(raw.accent_color, hexes.accent)
      ) {
        writes.primary_color = hexes.primary;
        writes.accent_color = hexes.accent;
      }
      break;
    }
    case "fonts": {
      const v = input as z.infer<(typeof settingsPatchSchemas)["fonts"]>;
      if (!isFontPairingId(v.pairing)) {
        fields.pairing = "Pick a font style.";
        break;
      }
      writes.font_pairing = v.pairing;
      break;
    }
    case "links": {
      const v = input as z.infer<(typeof settingsPatchSchemas)["links"]>;
      if (v.instagram !== undefined) {
        const r = normalizeSocialUrl("instagram", v.instagram);
        if (!r.ok) fields.instagram = r.error;
        else writes.instagram_url = r.value;
      }
      if (v.youtube !== undefined) {
        const r = normalizeSocialUrl("youtube", v.youtube);
        if (!r.ok) fields.youtube = r.error;
        else writes.youtube_url = r.value;
      }
      if (v.tiktok !== undefined) {
        const r = normalizeSocialUrl("tiktok", v.tiktok);
        if (!r.ok) fields.tiktok = r.error;
        else writes.tiktok_url = r.value;
      }
      if (v.facebook !== undefined) {
        const r = normalizeSocialUrl("facebook", v.facebook);
        if (!r.ok) fields.facebook = r.error;
        else writes.facebook_url = r.value;
      }
      if (v.footer_text !== undefined) {
        const r = normalizeFooterText(v.footer_text);
        if (!r.ok) fields.footer_text = r.error;
        else writes.footer_text = r.value;
      }
      break;
    }
    case "logo": {
      // The route resolves mediaId → stored path (and runs the
      // public-photo allowlist) before this runs.
      if (resolvedLogoPath === undefined) {
        throw new MobileApiError(400, "validation", "Pick a logo first.", {
          mediaId: "Pick a logo first.",
        });
      }
      writes.logo_path = resolvedLogoPath;
      break;
    }
    case "portal": {
      const v = input as z.infer<(typeof settingsPatchSchemas)["portal"]>;
      const r = normalizePortalInstallLabel(v.portal_install_label);
      if (!r.ok) fields.portal_install_label = r.error;
      else writes.portal_install_label = r.value;
      break;
    }
    case "contact": {
      const v = input as z.infer<(typeof settingsPatchSchemas)["contact"]>;
      const r = normalizeAdminEmail(v.admin_email);
      if (!r.ok) fields.admin_email = r.error;
      else writes.admin_email = r.value;
      break;
    }
  }

  if (Object.keys(fields).length > 0) throw validationError(fields);
  return writes;
}

/**
 * The PATCH, inside withIdempotency's transaction: stale
 * baseHash → 409 with the latest (not stored — only 2xx is),
 * validation → 400, else diff-only write + log.
 */
export function patchSettingsComposite(
  tx: Tx,
  group: SettingsGroup,
  input: SettingsPatchInput,
  userId: number,
  resolvedLogoPath?: string
): { status: number; payload: unknown } {
  const raw = readGroupRaw(tx, group);
  const currentHash = groupHash(group, raw);
  if (input.baseHash !== currentHash) {
    return {
      status: 409,
      payload: {
        conflict: true,
        latest: { values: toGroupView(group, raw), hash: currentHash },
      },
    };
  }

  const writes = buildWrites(group, input, raw, resolvedLogoPath);
  const result = writeGroupSettings(tx, group, writes, userId);
  return {
    status: 200,
    payload: {
      values: toGroupView(group, result.values),
      hash: groupHash(group, result.values),
      changed: result.changed,
      previous: toGroupView(group, result.previous),
    },
  };
}

export { isSettingsGroup };
export type { SettingsGroup };
