import React from "react";
import type { LucideIcon } from "lucide-react";
import { Icon } from "./Icon";
import { ICON_BADGE_TONES, type IconBadgeTone } from "./IconBadge";

/*
 * UI polish pass (2026-11-30) — friendly empty state: icon in a
 * soft tint circle, one line of copy, at most one action. No
 * illustrations (asset maintenance Myah never asked for).
 *
 * UI round 2 (2026-12-01): 96px tinted circle + 40px section-hue
 * icon, heading 18/600, one short benefit line, one verb button.
 * `sm` (56px circle) for section-level empties inside a screen.
 */

interface EmptyStateProps {
  icon: LucideIcon;
  title: React.ReactNode;
  body?: React.ReactNode;
  action?: React.ReactNode;
  /** Section hue for the circle (matches the IconBadge wells). */
  tone?: IconBadgeTone;
  size?: "md" | "sm";
  className?: string;
}

export function EmptyState({
  icon,
  title,
  body,
  action,
  tone = "brand",
  size = "md",
  className = "",
}: EmptyStateProps) {
  const small = size === "sm";
  return (
    <div
      className={`flex flex-col items-center px-4 text-center ${small ? "py-6" : "py-12"} ${className}`}
    >
      <span
        className={`flex items-center justify-center rounded-full ${ICON_BADGE_TONES[tone]} ${
          small ? "h-14 w-14" : "h-24 w-24"
        }`}
      >
        <Icon icon={icon} size={small ? 24 : 40} />
      </span>
      <p className="mt-4 font-sans text-ui-row font-semibold text-ui-text">{title}</p>
      {body != null && (
        <p className="mt-1 max-w-xs font-sans text-ui-secondary text-ui-muted">{body}</p>
      )}
      {action != null && <div className="mt-4">{action}</div>}
    </div>
  );
}
