import React from "react";

/*
 * UI polish pass (2026-11-30) — sticky sheet header: grab handle,
 * sans title, leading/trailing slots for Cancel / Done.
 *
 * UI round 2 (2026-12-01): merged anatomy — 36×4 grabber, 56px
 * header row, 24px horizontal padding, title on the ui-row type
 * token. Used by components/ui/Sheet for every /m sheet.
 */

interface SheetHeaderProps {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  leading?: React.ReactNode;
  trailing?: React.ReactNode;
  className?: string;
}

export function SheetHeader({
  title,
  subtitle,
  leading,
  trailing,
  className = "",
}: SheetHeaderProps) {
  return (
    <div className={`sticky top-0 z-10 border-b border-ui-border bg-surface ${className}`}>
      <div className="flex justify-center pt-2" aria-hidden="true">
        <span className="h-1 w-9 rounded-full bg-ui-border-strong" />
      </div>
      <div className="flex min-h-14 items-center gap-2 px-6 pb-2">
        <div className="flex min-w-11 items-center">{leading}</div>
        <div className="min-w-0 flex-1 text-center">
          <p className="truncate font-sans text-ui-row font-semibold text-ui-text">
            {title}
          </p>
          {subtitle != null && (
            <p className="truncate font-sans text-ui-caption text-ui-muted">{subtitle}</p>
          )}
        </div>
        <div className="flex min-w-11 items-center justify-end">{trailing}</div>
      </div>
    </div>
  );
}
