import React from "react";
import Link from "next/link";
import type { LucideIcon } from "lucide-react";
import { Icon } from "./Icon";

/*
 * UI polish pass (2026-11-30) — one bottom-tab item: lucide icon
 * over a label, always both (never icon-only for Myah). Active
 * state is the brand primary on a soft tint pill; inactive is
 * muted. Tab order and labels are the caller's and must not
 * change in this pass.
 *
 * UI round 2 (2026-12-01): label on the caption token (12/16 —
 * never below 12), on-scale spacing, press token.
 */

interface TabBarItemProps {
  href: string;
  label: string;
  icon: LucideIcon;
  active: boolean;
}

export function TabBarItem({ href, label, icon, active }: TabBarItemProps) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={`flex min-h-[52px] min-w-0 flex-col items-center justify-center gap-1 py-2 font-sans text-ui-caption font-medium transition duration-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary ${
        active ? "text-[var(--color-primary-text)]" : "text-ui-muted"
      }`}
    >
      <span
        className={`flex items-center justify-center rounded-full px-4 py-1 ${
          active ? "bg-primary/10" : ""
        }`}
      >
        <Icon icon={icon} size={20} />
      </span>
      {label}
    </Link>
  );
}
