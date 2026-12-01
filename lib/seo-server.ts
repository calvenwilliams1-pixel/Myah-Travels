import { getAllSettings, DEFAULT_SETTINGS } from "@/lib/settings";
import { resolveWelcomeContent } from "@/lib/welcome";
import type { SiteSeo } from "@/lib/seo";

/**
 * Site-wide SEO defaults from settings (bug hunt C1, 2026-12-01):
 * site_name + tagline + the welcome photo as the default share image
 * (logo as fallback). Server-side only — the pure builders are in
 * lib/seo.ts.
 */
export async function loadSiteSeo(): Promise<SiteSeo> {
  const settings = await getAllSettings();
  const welcome = resolveWelcomeContent(settings.welcome_content ?? null);
  const image = welcome.photo || settings.logo_path || null;
  return {
    siteName: settings.site_name || DEFAULT_SETTINGS.site_name,
    tagline: settings.tagline || DEFAULT_SETTINGS.tagline,
    image: image || null,
  };
}
