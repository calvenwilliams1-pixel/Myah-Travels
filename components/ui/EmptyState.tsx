import React from "react";
import type { LucideIcon } from "lucide-react";
import { Icon } from "./Icon";

/*
 * UI polish pass (2026-11-30) — friendly empty state: icon in a
 * soft tint circle, one line of copy, at most one action. No
 * illustrations (asset maintenance Myah never asked for).
 */

interface EmptyStateProps {
  icon: LucideIcon;
  title: React.ReactNode;
  body?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}

export function EmptyState({ icon, title, body, action, className = "" }: EmptyStateProps) {
  return (
    <div className={`flex flex-col items-center px-4 py-10 text-center ${className}`}>
      <span className="flex h-14 w-14 items-center justify-center rounded-full bg-primary/10 text-[var(--color-primary-text)]">
        <Icon icon={icon} size={24} />
      </span>
      <p className="mt-4 font-sans text-[15px] font-semibold leading-5 text-ui-text">{title}</p>
      {body != null && (
        <p className="mt-1 max-w-xs font-sans text-[13px] leading-[18px] text-ui-muted">{body}</p>
      )}
      {action != null && <div className="mt-4">{action}</div>}
    </div>
  );
}
