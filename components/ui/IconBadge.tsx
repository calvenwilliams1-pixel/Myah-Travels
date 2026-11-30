import React from "react";
import type { LucideIcon } from "lucide-react";
import { Icon } from "./Icon";

/*
 * UI polish pass (2026-11-30) — tinted icon well for section
 * identity on home cards and headers. Fixed travel-editorial hues
 * (never derived from the owner's palette, so they can't clash
 * with her brand colours); the ONE brand accent stays reserved
 * for state — active tab, primary actions, focus.
 */

export type IconBadgeTone = "brand" | "sky" | "emerald" | "amber" | "stone";

const TONES: Record<IconBadgeTone, string> = {
  brand: "bg-primary/10 text-[var(--color-primary-text)]",
  sky: "bg-sky-50 text-sky-700",
  emerald: "bg-emerald-50 text-emerald-700",
  amber: "bg-amber-50 text-amber-700",
  stone: "bg-stone-100 text-stone-700",
};

interface IconBadgeProps {
  icon: LucideIcon;
  tone?: IconBadgeTone;
  size?: "sm" | "md";
  className?: string;
}

export function IconBadge({ icon, tone = "brand", size = "md", className = "" }: IconBadgeProps) {
  const box = size === "sm" ? "h-8 w-8 rounded-ui-sm" : "h-9 w-9 rounded-ui";
  const glyph = size === "sm" ? 16 : 18;
  return (
    <span className={`inline-flex shrink-0 items-center justify-center ${box} ${TONES[tone]} ${className}`}>
      <Icon icon={icon} size={glyph} />
    </span>
  );
}
