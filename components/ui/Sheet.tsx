"use client";

import React, { useEffect, useRef } from "react";
import { X } from "lucide-react";
import { IconButton } from "./IconButton";
import { SheetHeader } from "./SheetHeader";
import { useDialogFocus } from "@/lib/hooks/useDialogFocus";

/*
 * UI round 2 (2026-12-01) — the one sheet anatomy for every /m
 * sheet: 36×4 grabber, 56px header, 24px horizontal padding, 20px
 * top radius, sticky footer (52px CTA + safe area), max 90dvh,
 * backdrop rgba(0,0,0,0.36), 220ms open. Bottom-anchored on
 * phone; centered max-560 modal at ≥640px (Drop 3 made
 * `tabletCentered` the default — pass false to opt out).
 *
 * Sheets mount/unmount with their open state (house pattern), so
 * the open animation plays on mount; there is no exit animation —
 * unmount is immediate, as before.
 *
 * Body scroll is locked while any sheet is open (reference
 * counted for nested sheets).
 *
 * Focus (pass4-seams R1): the panel takes focus on mount (unless
 * a child already claimed it via autoFocus), Tab cycles inside
 * the panel, Escape closes when `onClose` is passed (mirroring
 * backdrop tap — sheets that withhold onClose keep their guarded
 * close), and focus returns to the opener on unmount. See
 * lib/hooks/useDialogFocus.ts.
 */

let scrollLockCount = 0;

function lockScroll() {
  scrollLockCount += 1;
  if (scrollLockCount === 1) document.body.style.overflow = "hidden";
}

function unlockScroll() {
  scrollLockCount = Math.max(0, scrollLockCount - 1);
  if (scrollLockCount === 0) document.body.style.overflow = "";
}

interface SheetProps {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  /** Header left slot (e.g. a Cancel text button). */
  leading?: React.ReactNode;
  /** Header right slot (e.g. Done). Defaults to a close X when onClose is set. */
  trailing?: React.ReactNode;
  /** Sticky bottom area (primary CTA etc.). */
  footer?: React.ReactNode;
  /** Backdrop tap + default X. Omit for sheets that must not close on backdrop tap. */
  onClose?: () => void;
  closeLabel?: string;
  ariaLabel?: string;
  /** Centered modal at ≥640px instead of a bottom sheet. */
  tabletCentered?: boolean;
  /** Full-height panel (90dvh) — for editor sheets. */
  tall?: boolean;
  zClass?: string;
  bodyClassName?: string;
  panelClassName?: string;
  children: React.ReactNode;
}

export function Sheet({
  title,
  subtitle,
  leading,
  trailing,
  footer,
  onClose,
  closeLabel = "Close",
  ariaLabel,
  tabletCentered = true,
  tall = false,
  zClass = "z-50",
  bodyClassName = "",
  panelClassName = "",
  children,
}: SheetProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  useDialogFocus({ panelRef, onEscape: onClose });

  useEffect(() => {
    lockScroll();
    return unlockScroll;
  }, []);

  const defaultTrailing =
    trailing === undefined && onClose ? (
      <IconButton icon={X} label={closeLabel} onClick={onClose} className="-mr-2" />
    ) : (
      trailing
    );

  return (
    <div
      className={`fixed inset-0 ${zClass} flex items-end justify-center ${
        tabletCentered ? "sm:items-center" : ""
      }`}
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabel ?? (typeof title === "string" ? title : undefined)}
    >
      <div
        className="absolute inset-0 bg-black/[0.36] animate-fade-in"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        ref={panelRef}
        tabIndex={-1}
        className={`relative flex w-full max-w-2xl flex-col overflow-hidden rounded-t-ui-sheet bg-surface shadow-sheet animate-sheet-up focus:outline-none ${
          tall
            ? tabletCentered
              ? "h-[90dvh] sm:h-auto"
              : "h-[90dvh]"
            : "max-h-[90dvh]"
        } ${
          tabletCentered
            ? "sm:max-w-[560px] sm:rounded-ui-sheet sm:h-auto sm:max-h-[90dvh]"
            : ""
        } ${panelClassName}`}
      >
        <SheetHeader
          className="shrink-0"
          title={title}
          subtitle={subtitle}
          leading={leading}
          trailing={defaultTrailing}
        />
        <div className={`grow overflow-y-auto px-6 py-4 ${bodyClassName}`}>
          {children}
        </div>
        {footer != null && (
          <div className="shrink-0 border-t border-ui-border bg-surface px-6 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}
