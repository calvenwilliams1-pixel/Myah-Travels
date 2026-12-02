/**
 * Settings groups (settings surface, 2026-11-30): the unit of
 * change for the phone settings API is the concern, not the
 * field and not the whole document — a palette is two keys that
 * must move together. This constant is the strict allowlist: a
 * group PATCH can only ever write its own keys, so phone saves
 * can never touch the dead keys, wording, or any other writer's
 * settings. (admin_email joined as the contact group in parity
 * fix slice G, 2026-12-01.)
 *
 * Pure data — safe to import from client components.
 */

export const SETTINGS_GROUPS = {
  identity: ["site_name", "tagline"],
  colours: ["primary_color", "accent_color"],
  fonts: ["font_pairing"],
  links: ["instagram_url", "youtube_url", "tiktok_url", "facebook_url", "footer_text"],
  logo: ["logo_path"],
  portal: ["portal_install_label"],
  contact: ["admin_email"],
} as const;

export type SettingsGroup = keyof typeof SETTINGS_GROUPS;

export function isSettingsGroup(value: string): value is SettingsGroup {
  return Object.prototype.hasOwnProperty.call(SETTINGS_GROUPS, value);
}

export function groupKeys(group: SettingsGroup): readonly string[] {
  return SETTINGS_GROUPS[group];
}
