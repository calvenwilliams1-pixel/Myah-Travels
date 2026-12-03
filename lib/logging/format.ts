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
  folderId: "folder",
  hidden: "visibility",
  // Booking sheets (Risky fix #47)
  bookedBy: "booked by",
  clientName: "client name",
  paxNames: "travellers",
  tripStart: "trip start",
  tripEnd: "trip end",
  reservations: "reservations",
  // Itinerary rows / sections / days (Risky fix #47)
  title: "title",
  themePreset: "cover style",
  themePack: "theme",
  themeArt: "artwork",
  timezone: "time zone",
  baseCity: "main city",
  startDate: "start date",
  endDate: "end date",
  themePresetOverride: "colours",
  notes: "notes",
  date: "date",
  // Segments (plan items)
  type: "kind",
  startTime: "start time",
  endTime: "end time",
  location: "place",
  instructions: "details",
  confirmation: "confirmation",
  referenceType: "reference type",
  referenceLabel: "reference",
  departureAirport: "from airport",
  arrivalAirport: "to airport",
  departureDatetime: "departure",
  arrivalDatetime: "arrival",
  airline: "airline",
  flightNumber: "flight number",
  isHighlighted: "highlight",
  imagePath: "photo",
  imageAlt: "photo description",
  dayId: "day",
  // Stays
  hotelName: "hotel",
  address: "address",
  checkInDate: "check-in date",
  checkOutDate: "check-out date",
  checkInTime: "check-in time",
  checkOutTime: "check-out time",
  kind: "kind",
  cruiseLine: "cruise line",
  cabin: "cabin",
  deck: "deck",
  embarkPort: "embark port",
  disembarkPort: "disembark port",
  resortBrand: "resort",
  mealPlan: "meal plan",
  transfersIncluded: "transfers",
  transfersNote: "transfer notes",
  portsList: "ports",
  sectionId: "trip part",
  // Travel legs
  travelMode: "travel type",
  origin: "from",
  destination: "to",
  departureAt: "departure",
  arrivalAt: "arrival",
  originTimezone: "departure time zone",
  destinationTimezone: "arrival time zone",
  operator: "carrier",
  identifier: "flight number",
  reference: "reference",
  // Itinerary blocks
  blockType: "kind",
  slot: "placement",
  position: "position",
  imageUrl: "photo",
  textContent: "words",
  variant: "style",
  size: "size",
  paletteOverride: "colours",
};

const ENTITY_LABELS: Record<string, string> = {
  settings: "Site settings",
  media: "Photo",
  client: "Client",
  portal: "Portal",
  post: "Post",
  certification: "Certification",
  itinerary: "Trip",
  // Legacy wording rows used the singular (Risky fix #47).
  setting: "Site settings",
  booking: "Booking sheet",
  itinerary_section: "Trip part",
  itinerary_day: "Trip day",
  itinerary_segment: "Plan item",
  itinerary_stay: "Stay",
  itinerary_leg: "Travel leg",
  itinerary_block: "Trip block",
  guide: "Guide",
  review: "Review",
};

const ACTION_LABELS: Record<string, string> = {
  create: "created",
  update: "updated",
  delete: "deleted",
  export: "exported",
  hide: "hidden",
  restore: "restored",
  publish: "published",
  unpublish: "unpublished",
  schedule: "scheduled",
  unschedule: "unscheduled",
};

function changeKeys(changes: unknown): string[] {
  if (!Array.isArray(changes)) return [];
  const keys: string[] = [];
  for (const c of changes) {
    if (typeof c === "string") {
      keys.push(c);
    } else if (c && typeof c === "object") {
      // Settings writers emit {key, from, to}; the media writer
      // emits {field, from, to} (bug-hunt pass4-seams R3). Read
      // both so historical rows render their detail too.
      const obj = c as { key?: unknown; field?: unknown };
      if (typeof obj.key === "string") keys.push(obj.key);
      else if (typeof obj.field === "string") keys.push(obj.field);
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
    parsed.via === "m"
      ? " via phone"
      : parsed.via === "desktop"
        ? " on the computer"
        : parsed.via === "scheduled"
          ? " on schedule"
          : "";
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

  // Create/delete/transition rows carry a human label instead of
  // field changes (booking sheets, trip parts, post publish…
  // Risky fix #47): "Booking sheet created via phone: Smith Family".
  if (typeof parsed.label === "string" && parsed.label.trim()) {
    const entity = entityType ? ENTITY_LABELS[entityType] ?? entityType : "Item";
    const action = ACTION_LABELS[actionType] ?? actionType;
    return `${entity} ${action}${via}: ${parsed.label}`;
  }

  // A JSON row that only says where it came from still renders
  // with its surface instead of dropping it (R3).
  if (via) {
    const entity = entityType ? ENTITY_LABELS[entityType] ?? entityType : "Item";
    const action = ACTION_LABELS[actionType] ?? actionType;
    return `${entity} ${action}${via}`;
  }

  return fallback();
}
