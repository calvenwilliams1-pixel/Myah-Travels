import React from "react";
import type { LucideIcon } from "lucide-react";
import { Icon } from "./Icon";

/*
 * UI polish pass (2026-11-30) — tinted icon well for section
 * identity on home cards and headers. Fixed travel-editorial hues
 * (never derived from the owner's palette, so they can't clash
 * with her brand colours); the ONE brand accent stays reserved
 * for state — active tab, primary actions, focus.
 *
 * UI round 2 (2026-12-01): row wells 40px (icon 20, r12),
 * dashboard wells 56px (icon 28, r16). Hues unchanged.
 */

export type IconBadgeTone = "brand" | "sky" | "emerald" | "amber" | "stone";

export const ICON_BADGE_TONES: Record<IconBadgeTone, string> = {
  brand: "bg-primary/10 text-[var(--color-primary-text)]",
  sky: "bg-sky-50 text-sky-700",
  emerald: "bg-emerald-50 text-emerald-700",
  amber: "bg-amber-50 text-amber-700",
  stone: "bg-stone-100 text-stone-700",
};

const TONES = ICON_BADGE_TONES;

interface IconBadgeProps {
  icon: LucideIcon;
  tone?: IconBadgeTone;
  size?: "sm" | "md" | "lg";
  className?: string;
}

export function IconBadge({ icon, tone = "brand", size = "md", className = "" }: IconBadgeProps) {
  const box =
    size === "sm"
      ? "h-8 w-8 rounded-ui-sm"
      : size === "lg"
        ? "h-14 w-14 rounded-ui-lg"
        : "h-10 w-10 rounded-ui";
  const glyph = size === "sm" ? 16 : size === "lg" ? 28 : 20;
  return (
    <span className={`inline-flex shrink-0 items-center justify-center ${box} ${TONES[tone]} ${className}`}>
      <Icon icon={icon} size={glyph} />
    </span>
  );
}
