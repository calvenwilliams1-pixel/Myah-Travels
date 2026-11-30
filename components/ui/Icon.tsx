import React from "react";
import type { LucideIcon } from "lucide-react";

/*
 * UI polish pass (2026-11-30) — one icon treatment everywhere:
 * lucide stroke icons at 1.75, size 20 in chrome / 16 inline.
 * Icons are decorative by default (aria-hidden) because every
 * control Myah acts on carries a visible text label; pass `label`
 * only for a genuinely icon-only control, which then gets
 * role="img" + aria-label instead.
 */

interface IconProps {
  icon: LucideIcon;
  size?: number;
  /** Accessible name. Omit when a visible label sits next to it. */
  label?: string;
  className?: string;
}

export function Icon({ icon: Glyph, size = 20, label, className = "" }: IconProps) {
  if (label) {
    return (
      <Glyph
        size={size}
        strokeWidth={1.75}
        role="img"
        aria-label={label}
        className={className}
      />
    );
  }
  return (
    <Glyph
      size={size}
      strokeWidth={1.75}
      aria-hidden="true"
      focusable="false"
      className={className}
    />
  );
}
