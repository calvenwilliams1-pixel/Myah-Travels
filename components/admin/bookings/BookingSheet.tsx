"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { Check, Copy, Lock, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/Button";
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
 * The click-to-copy sheet (Step A). One narrow column meant to sit
 * beside ClientLinq in split-screen: click a row, it copies and
 * marks itself done, the highlight moves to the next row. Copied
 * marks persist on the booking, so an interrupted invoice resumes
 * where Myah left off.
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

interface BookingSheetProps {
  bookingId: number;
  booking: SheetBooking & { copiedFields: string | null };
  reservations: SheetReservation[];
}

export default function BookingSheet({ bookingId, booking, reservations }: BookingSheetProps) {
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
      const res = await fetch(`/api/bookings/${bookingId}/copied`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fieldKey, copied: isCopied }),
      });
      if (!res.ok) throw new Error("save failed");
    } catch {
      setError("Couldn't save your place — the copy still worked, but marks may not stick.");
    }
  }

  async function handleRowClick(row: SheetRow) {
    const ok = await copyText(row.value);
    if (!ok) {
      setError("Copy didn't work in this browser — select the text and copy it manually.");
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
      await fetch(`/api/bookings/${bookingId}/copied`, { method: "DELETE" });
    } catch {
      setError("Couldn't clear the marks — try again in a moment.");
    }
  }

  const doneCount = rows.filter((r) => copied.has(r.key)).length;

  return (
    <div className="max-w-[640px]">
      <div className="flex items-center justify-between gap-3 mb-4">
        <p className="text-sm text-gray-600" aria-live="polite">
          {rows.length === 0
            ? "Nothing to copy yet — add details in Edit."
            : doneCount === rows.length
              ? "All copied. Nice work."
              : `${doneCount} of ${rows.length} copied`}
        </p>
        {doneCount > 0 && (
          <Button variant="ghost" size="sm" icon={RotateCcw} onClick={handleReset}>
            Reset marks
          </Button>
        )}
      </div>

      {error && (
        <p className="mb-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      )}

      {sections.map((section) => (
        <section key={section.id} className="mb-6">
          <h3 className="sticky top-[var(--admin-header-h)] z-10 bg-gray-50 py-2 text-base font-semibold text-gray-900">
            {section.title}
          </h3>
          <div className="overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-card">
            {section.rows.map((row, i) => {
              const isCopied = copied.has(row.key);
              const isActive = activeKey === row.key && !isCopied;
              const isFlash = flashKey === row.key;
              if (row.info) {
                return (
                  <div
                    key={row.key}
                    className={`flex items-start gap-3 px-4 py-3 ${i > 0 ? "border-t border-gray-100" : ""}`}
                  >
                    <Icon icon={Lock} size={18} className="mt-0.5 shrink-0 text-gray-400" />
                    <div>
                      <span className="block text-xs font-medium uppercase tracking-wide text-gray-500">
                        {row.label}
                      </span>
                      <span className="block text-sm text-gray-500">{row.value}</span>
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
                  onClick={() => handleRowClick(row)}
                  aria-pressed={isCopied}
                  className={`flex w-full items-start gap-3 px-4 py-3 text-left transition-colors min-h-[52px] ${
                    i > 0 ? "border-t border-gray-100" : ""
                  } ${isCopied ? "opacity-50" : "hover:bg-gray-50"} ${
                    isActive ? "ring-2 ring-inset ring-[var(--color-primary)]" : ""
                  } ${isFlash ? "bg-green-50" : ""}`}
                >
                  <span className="mt-0.5 shrink-0">
                    {isCopied ? (
                      <Icon icon={Check} size={18} className="text-green-600" />
                    ) : (
                      <Icon icon={Copy} size={18} className="text-gray-400" />
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-xs font-medium uppercase tracking-wide text-gray-500">
                      {row.label}
                      {row.dropdown && (
                        <span className="ml-2 normal-case tracking-normal text-gray-400">
                          — type into the dropdown
                        </span>
                      )}
                    </span>
                    <span
                      className={`block break-words text-base text-gray-900 ${isCopied ? "line-through" : ""}`}
                    >
                      {row.value}
                    </span>
                  </span>
                  {isFlash && <span className="shrink-0 text-sm font-medium text-green-600">Copied</span>}
                </button>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}
