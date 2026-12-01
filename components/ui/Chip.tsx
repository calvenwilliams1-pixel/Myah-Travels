import React from "react";

/*
 * UI polish pass (2026-11-30) — quiet status chip. Tinted background
 * with darkened text (never raw semantic colour text on white —
 * #16a34a on white is only ~3.3:1). A chip always carries a word;
 * colour is never the only signal.
 *
 * UI round 2 (2026-12-01): tones repointed at the muted semantic
 * palette tokens (ui-success/ui-warning/ui-danger on their -bg
 * tints, ≥6:1). "info" keeps a blue tint for the inquiry badge.
 */

export type ChipTone = "neutral" | "success" | "warning" | "danger" | "info" | "brand";

const TONES: Record<ChipTone, string> = {
  neutral: "bg-black/[0.06] text-ui-muted",
  success: "bg-ui-success-bg text-ui-success",
  warning: "bg-ui-warning-bg text-ui-warning",
  danger: "bg-ui-danger-bg text-ui-danger",
  info: "bg-info/10 text-blue-800",
  brand: "bg-primary/10 text-[var(--color-primary-text)]",
};

interface ChipProps {
  tone?: ChipTone;
  /** Small leading dot in the tone colour. */
  dot?: boolean;
  children: React.ReactNode;
  className?: string;
}

export function Chip({ tone = "neutral", dot = false, children, className = "" }: ChipProps) {
  return (
    <span
      className={`inline-flex items-center gap-2 rounded-full px-3 py-1 font-sans text-ui-caption font-medium ${TONES[tone]} ${className}`}
    >
      {dot && <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-current" />}
      {children}
    </span>
  );
}
