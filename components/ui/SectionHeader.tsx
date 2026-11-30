import React from "react";

/*
 * UI polish pass (2026-11-30) — small uppercase section label over
 * a group, with an optional trailing action ("See all").
 */

interface SectionHeaderProps {
  children: React.ReactNode;
  trailing?: React.ReactNode;
  className?: string;
}

export function SectionHeader({ children, trailing, className = "" }: SectionHeaderProps) {
  return (
    <div className={`mb-2 flex items-center justify-between gap-2 px-1 ${className}`}>
      <h2 className="font-sans text-[13px] font-semibold uppercase leading-4 tracking-wide text-ui-muted">
        {children}
      </h2>
      {trailing}
    </div>
  );
}
