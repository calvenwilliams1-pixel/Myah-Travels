"use client";

import React, { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { X } from "lucide-react";
import { IconButton } from "@/components/ui/IconButton";

/** "+ New Portal" button + bottom-sheet form (name + optional dates). */
export default function NewPortalButton() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [departureDate, setDepartureDate] = useState("");
  const [returnDate, setReturnDate] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const keyRef = useRef(crypto.randomUUID());

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/m/portals", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": keyRef.current,
        },
        body: JSON.stringify({
          name: name.trim(),
          departureDate: departureDate || undefined,
          returnDate: returnDate || undefined,
        }),
      });
      const data = await res.json().catch(() => null);
      if (res.status === 201 && data?.portal?.id) {
        router.push(`/m/portals/${data.portal.id}?new=1`);
        router.refresh();
        return;
      }
      setError(data?.error?.message ?? "Couldn't create the portal. Try again.");
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="w-full rounded-ui bg-primary text-[var(--color-on-primary)] font-medium py-3 font-sans min-h-11 transition duration-100 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 mb-4"
      >
        + New Portal
      </button>

      {open && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/40"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-2xl max-h-[92vh] overflow-y-auto rounded-t-2xl bg-surface p-4 pb-6 shadow-sheet">
            <div className="flex justify-center -mt-1 mb-1" aria-hidden="true">
              <span className="h-1 w-9 rounded-full bg-ui-border-strong" />
            </div>
            <div className="flex items-center justify-between mb-3">
              <h2 className="font-sans text-[15px] font-semibold leading-5 text-ui-text">New portal</h2>
              <IconButton icon={X} label="Cancel" onClick={() => setOpen(false)} className="-mr-2" />
            </div>

            <label className="block font-sans text-sm font-medium text-ui-text mb-1">
              Trip name
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Amalfi Coast — The Millers"
              className="w-full rounded-ui border border-ui-border-strong px-3 py-2.5 font-sans text-base text-ui-text bg-surface focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary mb-3"
              maxLength={120}
            />

            <div className="grid grid-cols-2 gap-3 mb-4">
              <div>
                <label className="block font-sans text-sm font-medium text-ui-text mb-1">
                  Leaves
                </label>
                <input
                  type="date"
                  value={departureDate}
                  onChange={(e) => setDepartureDate(e.target.value)}
                  className="w-full rounded-ui border border-ui-border-strong px-3 py-2.5 font-sans text-base text-ui-text bg-surface focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary"
                />
              </div>
              <div>
                <label className="block font-sans text-sm font-medium text-ui-text mb-1">
                  Returns
                </label>
                <input
                  type="date"
                  value={returnDate}
                  min={departureDate || undefined}
                  onChange={(e) => setReturnDate(e.target.value)}
                  className="w-full rounded-ui border border-ui-border-strong px-3 py-2.5 font-sans text-base text-ui-text bg-surface focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary"
                />
              </div>
            </div>
            <p className="text-xs text-ui-muted mb-4">
              Dates are optional — you can add them later in Trip Details.
            </p>

            {error && (
              <p className="rounded-ui bg-danger/10 border border-danger/20 text-red-800 text-sm px-3 py-2 mb-3">
                {error}
              </p>
            )}

            <button
              type="button"
              disabled={saving || name.trim() === ""}
              onClick={save}
              className="w-full rounded-ui bg-primary text-[var(--color-on-primary)] font-medium py-3 disabled:opacity-50 font-sans min-h-11 transition duration-100 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
            >
              {saving ? "Creating…" : "Create portal"}
            </button>
          </div>
        </div>
      )}
    </>
  );
}
