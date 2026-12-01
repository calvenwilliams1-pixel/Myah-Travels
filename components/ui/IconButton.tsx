import React from "react";
import type { LucideIcon } from "lucide-react";
import { Icon } from "./Icon";

/*
 * UI polish pass (2026-11-30) — 44×44 icon-only button. Reserved
 * for universally understood affordances (close, back, overflow);
 * `label` is required and becomes the accessible name.
 *
 * UI round 2 (2026-12-01): press token (90ms).
 */

interface IconButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  icon: LucideIcon;
  label: string;
  size?: number;
}

export function IconButton({
  icon,
  label,
  size = 20,
  className = "",
  type,
  ...props
}: IconButtonProps) {
  return (
    <button
      type={type ?? "button"}
      aria-label={label}
      className={`inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-ui text-ui-muted transition duration-press hover:bg-black/[0.04] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 disabled:opacity-50 ${className}`}
      {...props}
    >
      <Icon icon={icon} size={size} />
    </button>
  );
}
