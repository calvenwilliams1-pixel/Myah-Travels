/**
 * Card vs full display for wall items (migration 0043).
 *
 * One resolver shared by the client wall, admin preview, print CSS
 * hooks, and the /m item sheet, so they can never drift apart.
 *
 * Rules:
 *  - Itinerary items are always "card" (they are link cards).
 *  - PDF-type items are always "card" — inline PDF embeds are broken
 *    on phone browsers; PDFs open in the DocumentViewer overlay.
 *    Office files share type "pdf" and are download-only cards.
 *  - An explicit display_mode on the row wins.
 *  - NULL (every pre-0043 row) falls back to the per-type default
 *    that matches pre-0043 rendering exactly: image/text full,
 *    everything else card.
 *
 * Pure module — no DB imports, safe in client components.
 */

export type DisplayMode = "card" | "full";

export interface DisplayModeItem {
  sourceType: string;
  /** Resolved item type: "pdf" | "image" | "text" | "itinerary". */
  type: string;
  displayMode?: string | null;
}

const ITINERARY_SOURCE_TYPES = ["itinerary", "itinerary_glance", "itinerary_today"];

export function resolveDisplayMode(item: DisplayModeItem): DisplayMode {
  if (ITINERARY_SOURCE_TYPES.includes(item.sourceType)) return "card";
  if (item.type === "pdf" || item.type === "itinerary") return "card";
  if (item.displayMode === "card" || item.displayMode === "full") {
    return item.displayMode;
  }
  return item.type === "image" || item.type === "text" ? "full" : "card";
}

/** The explicit value written for NEW uploads/attachments. */
export function defaultDisplayModeForType(type: string): DisplayMode {
  return type === "image" || type === "text" ? "full" : "card";
}

/** Whether "full" may be chosen for this item at all (PATCH guard). */
export function canBeFull(item: DisplayModeItem): boolean {
  if (ITINERARY_SOURCE_TYPES.includes(item.sourceType)) return false;
  return item.type === "image" || item.type === "text";
}
