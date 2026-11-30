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
      className={`flex min-h-[52px] flex-col items-center justify-center gap-0.5 py-1.5 font-sans text-[11px] font-medium leading-[14px] transition duration-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary ${
        active ? "text-[var(--color-primary-text)]" : "text-ui-muted"
      }`}
    >
      <span
        className={`flex items-center justify-center rounded-full px-3.5 py-0.5 ${
          active ? "bg-primary/10" : ""
        }`}
      >
        <Icon icon={icon} size={20} />
      </span>
      {label}
    </Link>
  );
}
