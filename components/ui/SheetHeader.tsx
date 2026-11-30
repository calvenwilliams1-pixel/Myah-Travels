import React from "react";

/*
 * UI polish pass (2026-11-30) — sticky sheet header: grab handle,
 * sans title, leading/trailing slots for Cancel / Done. Adopted by
 * the editor batch; built now so Batch 0 ships the full primitive
 * set. Sheet motion stays transform/opacity (200–220ms) with a
 * solid scrim — no backdrop blur on the Android TWA.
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
      <div className="flex min-h-[52px] items-center gap-2 px-3 pb-2">
        <div className="flex min-w-11 items-center">{leading}</div>
        <div className="min-w-0 flex-1 text-center">
          <p className="truncate font-sans text-[15px] font-semibold leading-5 text-ui-text">
            {title}
          </p>
          {subtitle != null && (
            <p className="truncate font-sans text-xs leading-4 text-ui-muted">{subtitle}</p>
          )}
        </div>
        <div className="flex min-w-11 items-center justify-end">{trailing}</div>
      </div>
    </div>
  );
}
