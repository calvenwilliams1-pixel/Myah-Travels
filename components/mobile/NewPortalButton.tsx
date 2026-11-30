"use client";

import React, { useRef, useState } from "react";
import { useRouter } from "next/navigation";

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
        className="w-full rounded-lg bg-primary text-white font-medium py-3 mb-4"
      >
        + New Portal
      </button>

      {open && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/40"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-2xl max-h-[92vh] overflow-y-auto rounded-t-2xl bg-white p-4 pb-6 shadow-xl">
            <div className="flex items-center justify-between mb-3">
              <h2 className="font-semibold text-gray-900">New portal</h2>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="text-gray-500 text-xl leading-none px-2"
                aria-label="Cancel"
              >
                ×
              </button>
            </div>

            <label className="block text-sm font-medium text-gray-700 mb-1">
              Trip name
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Amalfi Coast — The Millers"
              className="w-full rounded-lg border border-gray-300 px-3 py-2.5 mb-3"
              maxLength={120}
            />

            <div className="grid grid-cols-2 gap-3 mb-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Leaves
                </label>
                <input
                  type="date"
                  value={departureDate}
                  onChange={(e) => setDepartureDate(e.target.value)}
                  className="w-full rounded-lg border border-gray-300 px-3 py-2.5"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Returns
                </label>
                <input
                  type="date"
                  value={returnDate}
                  min={departureDate || undefined}
                  onChange={(e) => setReturnDate(e.target.value)}
                  className="w-full rounded-lg border border-gray-300 px-3 py-2.5"
                />
              </div>
            </div>
            <p className="text-xs text-gray-500 mb-4">
              Dates are optional — you can add them later in Trip Details.
            </p>

            {error && (
              <p className="rounded-lg bg-red-50 border border-red-200 text-red-800 text-sm px-3 py-2 mb-3">
                {error}
              </p>
            )}

            <button
              type="button"
              disabled={saving || name.trim() === ""}
              onClick={save}
              className="w-full rounded-lg bg-primary text-white font-medium py-3 disabled:opacity-50"
            >
              {saving ? "Creating…" : "Create portal"}
            </button>
          </div>
        </div>
      )}
    </>
  );
}
