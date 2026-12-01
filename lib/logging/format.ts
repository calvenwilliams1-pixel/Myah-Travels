/**
 * Human-readable activity details (parity fix slice A, 2026-12-01).
 * Some writers store machine JSON in activity_log.details (settings
 * group saves, media edits, inquiry conversions); the dashboard used
 * to print it raw. This formats those rows into plain words and
 * passes plain-text details through untouched. Pure — no DB imports.
 */

const GROUP_LABELS: Record<string, string> = {
  identity: "site name & tagline",
  colours: "colours",
  fonts: "fonts",
  links: "links",
  logo: "logo",
  portal: "portal button label",
};

const KEY_LABELS: Record<string, string> = {
  site_name: "site name",
  tagline: "tagline",
  primary_color: "primary colour",
  accent_color: "accent colour",
  font_pairing: "fonts",
  font_family: "fonts",
  instagram_url: "Instagram",
  youtube_url: "YouTube",
  tiktok_url: "TikTok",
  facebook_url: "Facebook",
  footer_text: "footer line",
  logo_path: "logo",
  portal_install_label: "portal button label",
  caption: "label",
  altText: "description",
  category: "group",
  tags: "tags",
};

const ENTITY_LABELS: Record<string, string> = {
  settings: "Site settings",
  media: "Photo",
  client: "Client",
  portal: "Portal",
  post: "Post",
  certification: "Certification",
  itinerary: "Trip",
};

const ACTION_LABELS: Record<string, string> = {
  create: "created",
  update: "updated",
  delete: "deleted",
  export: "exported",
};

function changeKeys(changes: unknown): string[] {
  if (!Array.isArray(changes)) return [];
  const keys: string[] = [];
  for (const c of changes) {
    if (typeof c === "string") keys.push(c);
    else if (c && typeof c === "object" && typeof (c as { key?: unknown }).key === "string") {
      keys.push((c as { key: string }).key);
    }
  }
  return keys;
}

export function formatActivityDetails(
  details: string | null | undefined,
  actionType: string,
  entityType?: string | null
): string {
  const fallback = (): string => {
    const entity = entityType ? ENTITY_LABELS[entityType] ?? entityType : "";
    const action = ACTION_LABELS[actionType] ?? actionType;
    return entity ? `${entity} ${action}` : action;
  };

  if (!details) return fallback();
  const trimmed = details.trim();
  if (!trimmed.startsWith("{")) return details;

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(trimmed) as Record<string, unknown>;
  } catch {
    return fallback();
  }
  if (!parsed || typeof parsed !== "object") return fallback();

  const via =
    parsed.via === "m" ? " via phone" : parsed.via === "desktop" ? " on the computer" : "";
  const keys = changeKeys(parsed.changes).map((k) => KEY_LABELS[k] ?? k);

  if (typeof parsed.group === "string") {
    const group = GROUP_LABELS[parsed.group] ?? parsed.group;
    const detail = keys.length > 0 ? ` (${keys.join(", ")})` : "";
    return `Site settings updated${via}: ${group}${detail}`;
  }

  if (parsed.via === "inquiry") {
    return typeof parsed.portalName === "string" && parsed.portalName
      ? `Trip started from an inquiry: ${parsed.portalName}`
      : "Trip started from an inquiry";
  }

  if (keys.length > 0) {
    const entity = entityType ? ENTITY_LABELS[entityType] ?? entityType : "Item";
    const action = ACTION_LABELS[actionType] ?? actionType;
    return `${entity} ${action}${via}: ${keys.join(", ")}`;
  }

  return fallback();
}
