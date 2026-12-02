"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { Check, Copy, Lock, RotateCcw } from "lucide-react";
import { Icon } from "@/components/ui/Icon";
import {
  buildSheetSections,
  copyableRows,
  nextUncopiedKey,
  parseCopied,
  type SheetBooking,
  type SheetReservation,
  type SheetRow,
} from "@/lib/bookings/fields";

/**
 * The tap-to-copy sheet on the phone (parity fix slice E) — the
 * same sheet as the computer's, one column for the phone: tap a
 * row, it copies and marks itself done, the highlight moves to
 * the next row. Any row can be tapped out of order. Copied marks
 * live on the booking record itself, so they match the computer.
 */

async function copyText(value: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      return true;
    }
    throw new Error("Clipboard API unavailable");
  } catch {
    const ta = document.createElement("textarea");
    ta.value = value;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch {
      ok = false;
    }
    document.body.removeChild(ta);
    return ok;
  }
}

interface BookingSheetMobileProps {
  bookingId: number;
  booking: SheetBooking & { copiedFields: string | null };
  reservations: SheetReservation[];
}

export default function BookingSheetMobile({
  bookingId,
  booking,
  reservations,
}: BookingSheetMobileProps) {
  const sections = useMemo(
    () => buildSheetSections(booking, reservations),
    [booking, reservations]
  );
  const rows = useMemo(() => copyableRows(sections), [sections]);
  const [copied, setCopied] = useState<Set<string>>(
    () => new Set(parseCopied(booking.copiedFields))
  );
  const [activeKey, setActiveKey] = useState<string | null>(() =>
    nextUncopiedKey(rows, new Set(parseCopied(booking.copiedFields)))
  );
  const [flashKey, setFlashKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const rowRefs = useRef<Map<string, HTMLButtonElement>>(new Map());

  useEffect(() => {
    if (!flashKey) return;
    const t = setTimeout(() => setFlashKey(null), 1200);
    return () => clearTimeout(t);
  }, [flashKey]);

  async function persist(fieldKey: string, isCopied: boolean) {
    try {
      const res = await fetch(`/api/m/bookings/${bookingId}/copied`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({ fieldKey, copied: isCopied }),
      });
      if (!res.ok) throw new Error("save failed");
    } catch {
      setError("Couldn't save your place — the copy still worked, but marks may not stick.");
    }
  }

  async function handleRowTap(row: SheetRow) {
    const ok = await copyText(row.value);
    if (!ok) {
      setError("Copy didn't work on this phone — press and hold the text to copy it.");
      return;
    }
    setError(null);
    setFlashKey(row.key);
    if (!copied.has(row.key)) {
      const next = new Set(copied);
      next.add(row.key);
      setCopied(next);
      void persist(row.key, true);
      const upcoming = nextUncopiedKey(rows, next, row.key);
      setActiveKey(upcoming);
      if (upcoming) {
        requestAnimationFrame(() => {
          rowRefs.current.get(upcoming)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
        });
      }
    } else {
      setActiveKey(row.key);
    }
  }

  async function handleReset() {
    setCopied(new Set());
    setActiveKey(rows[0]?.key ?? null);
    try {
      const res = await fetch(`/api/m/bookings/${bookingId}/copied`, {
        method: "DELETE",
        headers: { "Idempotency-Key": crypto.randomUUID() },
      });
      if (!res.ok) throw new Error("reset failed");
    } catch {
      setError("Couldn't clear the marks — try again in a moment.");
    }
  }

  const doneCount = rows.filter((r) => copied.has(r.key)).length;

  return (
    <div>
      <div className="flex items-center justify-between gap-3 mb-4">
        <p className="font-sans text-ui-secondary text-ui-muted" aria-live="polite">
          {rows.length === 0
            ? "Nothing to copy yet — add details in Edit."
            : doneCount === rows.length
              ? "All copied. Nice work."
              : `${doneCount} of ${rows.length} copied`}
        </p>
        {doneCount > 0 && (
          <button
            type="button"
            onClick={handleReset}
            className="inline-flex items-center gap-2 font-sans text-ui-secondary font-medium text-[var(--color-primary-text)] min-h-11 px-2 rounded-ui-sm transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <Icon icon={RotateCcw} size={16} aria-hidden="true" />
            Reset marks
          </button>
        )}
      </div>

      {error && (
        <p className="mb-4 rounded-ui border border-ui-danger/30 bg-surface px-3 py-2 font-sans text-ui-secondary text-ui-danger">
          {error}
        </p>
      )}

      {sections.map((section) => (
        <section key={section.id} className="mb-6">
          <h2 className="sticky top-14 z-10 bg-canvas py-2 font-sans text-ui-row font-semibold text-ui-text">
            {section.title}
          </h2>
          <div className="overflow-hidden rounded-ui-lg border border-ui-border bg-surface shadow-card">
            {section.rows.map((row, i) => {
              const isCopied = copied.has(row.key);
              const isActive = activeKey === row.key && !isCopied;
              const isFlash = flashKey === row.key;
              if (row.info) {
                return (
                  <div
                    key={row.key}
                    className={`flex items-start gap-3 px-4 py-3 ${i > 0 ? "border-t border-ui-border" : ""}`}
                  >
                    <Icon icon={Lock} size={18} className="mt-1 shrink-0 text-ui-muted" />
                    <div>
                      <span className="block font-sans text-ui-caption font-medium uppercase tracking-wide text-ui-muted">
                        {row.label}
                      </span>
                      <span className="block font-sans text-ui-secondary text-ui-muted">
                        {row.value}
                      </span>
                    </div>
                  </div>
                );
              }
              return (
                <button
                  key={row.key}
                  type="button"
                  ref={(el) => {
                    if (el) rowRefs.current.set(row.key, el);
                    else rowRefs.current.delete(row.key);
                  }}
                  onClick={() => handleRowTap(row)}
                  aria-pressed={isCopied}
                  className={`flex w-full items-start gap-3 px-4 py-3 text-left transition duration-press min-h-14 ${
                    i > 0 ? "border-t border-ui-border" : ""
                  } ${isCopied ? "opacity-50" : "active:bg-black/[0.04]"} ${
                    isActive ? "ring-2 ring-inset ring-primary" : ""
                  } ${isFlash ? "bg-primary/10" : ""}`}
                >
                  <span className="mt-1 shrink-0">
                    {isCopied ? (
                      <Icon icon={Check} size={18} className="text-primary" />
                    ) : (
                      <Icon icon={Copy} size={18} className="text-ui-muted" />
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-sans text-ui-caption font-medium uppercase tracking-wide text-ui-muted">
                      {row.label}
                      {row.dropdown && (
                        <span className="ml-2 normal-case tracking-normal text-ui-muted">
                          — type into the dropdown
                        </span>
                      )}
                    </span>
                    <span
                      className={`block break-words font-sans text-ui-body text-ui-text ${isCopied ? "line-through" : ""}`}
                    >
                      {row.value}
                    </span>
                  </span>
                  {isFlash && (
                    <span className="shrink-0 font-sans text-ui-secondary font-medium text-[var(--color-primary-text)]">
                      Copied
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}
