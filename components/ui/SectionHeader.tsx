import React from "react";

/*
 * UI polish pass (2026-11-30) — small uppercase section label over
 * a group, with an optional trailing action ("See all").
 *
 * UI round 2 (2026-12-01): caption type token (12/16), 8px below.
 */

interface SectionHeaderProps {
  children: React.ReactNode;
  trailing?: React.ReactNode;
  className?: string;
}

export function SectionHeader({ children, trailing, className = "" }: SectionHeaderProps) {
  return (
    <div className={`mb-2 flex items-center justify-between gap-2 px-1 ${className}`}>
      <h2 className="font-sans text-ui-caption font-semibold uppercase tracking-wide text-ui-muted">
        {children}
      </h2>
      {trailing}
    </div>
  );
}
