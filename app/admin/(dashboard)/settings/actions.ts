"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireAuth } from "@/lib/auth";
import {
  getAllSettings,
  setMultipleSettings,
  addCertification,
  deleteCertification,
} from "@/lib/settings";
import { logActivity } from "@/lib/logging";
import { isFontPairingId } from "@/lib/theme/font-pairings";
import {
  normalizeFooterText,
  normalizePortalInstallLabel,
  normalizeSiteName,
  normalizeSocialUrl,
  normalizeTagline,
  type NormalizeResult,
} from "@/lib/settings/normalize";

function isValidHexColor(color: string): boolean {
  return /^#[0-9a-fA-F]{6}$/.test(color);
}

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function fail(message: string): never {
  redirect(`/admin/settings?error=${encodeURIComponent(message)}`);
}

export async function saveSettingsAction(formData: FormData) {
  const user = await requireAuth();

  const settingsData: Record<string, string> = {};
  const keys = [
    "site_name",
    "tagline",
    "primary_color",
    "secondary_color",
    "accent_color",
    "font_family",
    "font_pairing",
    "admin_email",
    "footer_text",
    "logo_path",
    "instagram_url",
    "tiktok_url",
    "facebook_url",
    "youtube_url",
    "portal_install_label",
  ];

  for (const key of keys) {
    const value = formData.get(key);
    if (value !== null && value !== undefined) {
      settingsData[key] = String(value);
    }
  }

  for (const colorKey of ["primary_color", "secondary_color", "accent_color"]) {
    if (settingsData[colorKey] && !isValidHexColor(settingsData[colorKey])) {
      fail(`Invalid color format for ${colorKey}. Use #RRGGBB`);
    }
  }

  if (settingsData.admin_email && !isValidEmail(settingsData.admin_email)) {
    fail("Invalid email format for admin email");
  }

  // Font pairing must be one of the curated ids — anything else is
  // dropped so a hand-crafted post can't store a junk value
  // (ThemeProvider would fall back to Classic anyway).
  if (settingsData.font_pairing && !isFontPairingId(settingsData.font_pairing)) {
    delete settingsData.font_pairing;
  }

  // Shared normalization (parity pass, 2026-12-01): the phone
  // settings API's caps and social-link canonicalization now apply
  // here too — but only to fields that actually changed, so an
  // untouched legacy value never blocks another field's save (the
  // phone's changed-fields-only rule). TikTok/Facebook have no
  // normalizer yet and stay as typed (trimmed).
  const current = await getAllSettings();
  const normalizeIfChanged = (
    key: string,
    normalize: (raw: string) => NormalizeResult
  ) => {
    const submitted = settingsData[key];
    if (submitted === undefined) return;
    if (submitted === (current[key] ?? "")) return;
    const r = normalize(submitted);
    if (!r.ok) fail(r.error);
    settingsData[key] = r.value;
  };
  normalizeIfChanged("site_name", normalizeSiteName);
  normalizeIfChanged("tagline", normalizeTagline);
  normalizeIfChanged("footer_text", normalizeFooterText);
  normalizeIfChanged("portal_install_label", normalizePortalInstallLabel);
  normalizeIfChanged("instagram_url", (raw) => normalizeSocialUrl("instagram", raw));
  normalizeIfChanged("youtube_url", (raw) => normalizeSocialUrl("youtube", raw));
  for (const key of ["tiktok_url", "facebook_url"]) {
    if (settingsData[key] !== undefined) settingsData[key] = settingsData[key].trim();
  }

  await setMultipleSettings(settingsData);

  await logActivity({
    userId: Number(user.id),
    actionType: "update",
    entityType: "settings",
    details: "Updated site settings",
  });

  // Brand settings (colours, fonts) render through the public
  // layout's ThemeProvider, which is ISR-cached for an hour —
  // revalidate on save so a change shows on the site right away
  // instead of whenever the cache happens to roll over.
  revalidatePath("/", "layout");

  redirect("/admin/settings");
}

export async function addCertificationAction(formData: FormData) {
  const user = await requireAuth();

  const title = String(formData.get("title") || "");
  const organization = String(formData.get("organization") || "");
  const yearEarned = String(formData.get("yearEarned") || "");

  if (!title) {
    return;
  }

  if (yearEarned && !/^\d{4}$/.test(yearEarned)) {
    fail("Year must be 4 digits (e.g., 2026)");
  }

  await addCertification({
    title,
    organization: organization || undefined,
    yearEarned: yearEarned || undefined,
  });

  await logActivity({
    userId: Number(user.id),
    actionType: "create",
    entityType: "certification",
    details: `Added certification: ${title}`,
  });

  redirect("/admin/settings");
}

export async function deleteCertificationAction(formData: FormData) {
  const user = await requireAuth();

  const id = Number(formData.get("id"));

  if (!id) return;

  await deleteCertification(id);

  await logActivity({
    userId: Number(user.id),
    actionType: "delete",
    entityType: "certification",
    entityId: id,
    details: "Deleted certification",
  });

  redirect("/admin/settings");
}
