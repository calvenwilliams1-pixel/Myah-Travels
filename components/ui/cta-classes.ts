/*
 * UI round 2 (2026-12-01) — shared classes for the hand-rolled
 * full-width CTAs in /m sheets. 52px tall (the sheet footer CTA
 * spec), on-primary text colour (adapts to light brand palettes,
 * unlike Button's fixed white), press token. /m-only.
 */

export const CTA_PRIMARY =
  "flex min-h-[52px] w-full items-center justify-center gap-2 rounded-ui bg-primary text-[var(--color-on-primary)] font-sans text-ui-body font-medium transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 disabled:opacity-50";

export const CTA_SECONDARY =
  "flex min-h-[52px] w-full items-center justify-center gap-2 rounded-ui border border-ui-border-strong bg-surface text-ui-text font-sans text-ui-body font-medium transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 disabled:opacity-50";

export const CTA_DANGER =
  "flex min-h-[52px] w-full items-center justify-center gap-2 rounded-ui border border-ui-danger/30 bg-surface text-ui-danger font-sans text-ui-body font-medium transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 disabled:opacity-50";

export const CTA_DANGER_SOLID =
  "flex min-h-[52px] w-full items-center justify-center gap-2 rounded-ui bg-danger text-white font-sans text-ui-body font-medium transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 disabled:opacity-50";
