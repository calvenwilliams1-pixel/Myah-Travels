import React from "react";

/*
 * UI polish pass (2026-11-30) — quiet status chip. Tinted background
 * with darkened text (never raw semantic colour text on white —
 * #16a34a on white is only ~3.3:1). A chip always carries a word;
 * colour is never the only signal.
 */

export type ChipTone = "neutral" | "success" | "warning" | "danger" | "info" | "brand";

const TONES: Record<ChipTone, string> = {
  neutral: "bg-black/[0.06] text-ui-muted",
  success: "bg-success/10 text-green-800",
  warning: "bg-warning/10 text-amber-800",
  danger: "bg-danger/10 text-red-800",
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
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 font-sans text-xs font-medium leading-4 ${TONES[tone]} ${className}`}
    >
      {dot && <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-current" />}
      {children}
    </span>
  );
}
