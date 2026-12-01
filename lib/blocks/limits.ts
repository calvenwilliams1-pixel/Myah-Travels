// Shared limits for post block data (blocks-editable plan,
// 2026-11-30). Desktop block editors historically enforced NO caps
// (verified Slice 0, 2026-11-30) — these numbers are the panel's
// proposals, adopted as the shared contract. Desktop adopts them in
// the parity pass; until then the server ratchet (schemas.ts) makes
// sure pre-existing oversized desktop data never bricks phone saves.
//
// Two tiers:
//  - UI caps: what the phone sheet lets Myah add. Existing rows
//    beyond a UI cap are shown in full; Add disables. Never
//    truncate.
//  - Server hard caps: generous safety limits enforced on changed
//    fields only (ratchet).

export const BLOCK_LIMITS = {
  quickFacts: { uiRows: 20, serverRows: 100, label: 120, value: 300 },
  prosCons: { uiItems: 12, serverItems: 100, item: 300 },
  verdict: { text: 1000, ratingMin: 0, ratingMax: 5 },
  callout: { text: 1000 },
  quote: { text: 1000, author: 120 },
  image: { alt: 200, caption: 300, url: 2048 },
  gallery: { uiPhotos: 24, serverPhotos: 100, caption: 300, url: 2048 },
  /** Serialized size cap for one block's data object. */
  blockBytes: 32 * 1024,
  /** Serialized size cap for a whole phone patch body. */
  patchBytes: 256 * 1024,
} as const;

/** Callout variants — mirrors CalloutData in types/blocks.ts. */
export const CALLOUT_VARIANTS = ["tip", "warning", "info"] as const;
export type CalloutVariant = (typeof CALLOUT_VARIANTS)[number];

/**
 * Block types whose CONTENTS the phone may edit (blocks-editable
 * plan v1). Title/hero/first-body keep their dedicated fields;
 * 2nd+ bodies and unknown types stay read-only on the phone.
 */
export const EDITABLE_PHONE_BLOCK_TYPES = [
  "quickFacts",
  "prosCons",
  "verdict",
  "callout",
  "quote",
  "image",
  "gallery",
] as const;
export type EditablePhoneBlockType =
  (typeof EDITABLE_PHONE_BLOCK_TYPES)[number];

export function isEditablePhoneBlockType(
  type: string
): type is EditablePhoneBlockType {
  return (EDITABLE_PHONE_BLOCK_TYPES as readonly string[]).includes(type);
}

/**
 * Add-section caps (add-section plan, 2026-12-01). The phone may
 * ADD the 7 editable types plus body ("Text section", multi-body
 * plan 2026-12-01, capped separately below). Three are singletons
 * (starter template maxCounts); the total mirrors MAX_LAYOUT_BLOCKS.
 * Caps gate ADD only — over-cap posts (desktop-made) stay fully
 * editable/removable on the phone (grandfathering).
 */
export const PHONE_SINGLETON_BLOCK_TYPES = [
  "quickFacts",
  "prosCons",
  "verdict",
] as const;

export const MAX_PHONE_POST_BLOCKS = 60;

/**
 * Multi-body plan (2026-12-01): cap on body ("Text section")
 * blocks the phone may ADD. 60 total is too permissive for
 * text-heavy sections (render time on mid-range Android). Caps
 * gate ADD only — posts above the cap (desktop-made) stay fully
 * editable/removable on the phone (grandfathering).
 */
export const MAX_PHONE_BODY_BLOCKS = 12;
