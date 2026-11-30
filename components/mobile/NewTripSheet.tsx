"use client";

import React, { useRef, useState } from "react";
import { useRouter } from "next/navigation";

export default function NewTripSheet({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [departureDate, setDepartureDate] = useState("");
  const [returnDate, setReturnDate] = useState("");
  const [travellerName, setTravellerName] = useState("");
  const [travellerEmail, setTravellerEmail] = useState("");
  const [sendInvite, setSendInvite] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [duplicateWarning, setDuplicateWarning] = useState<string | null>(null);
  const keyRef = useRef(crypto.randomUUID());

  async function save(confirmDuplicate = false) {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/m/trips", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": keyRef.current,
        },
        body: JSON.stringify({
          name: name.trim(),
          departureDate: departureDate || undefined,
          returnDate: returnDate || undefined,
          travellerName: travellerName.trim() || undefined,
          travellerEmail: travellerEmail.trim() || undefined,
          sendInvite: travellerEmail.trim() ? sendInvite : undefined,
          confirmDuplicate: confirmDuplicate || undefined,
        }),
      });
      const data = await res.json().catch(() => null);
      if (res.status === 201 && data?.itineraryId) {
        router.push(`/m/trips/${data.itineraryId}`);
        router.refresh();
        return;
      }
      if (res.status === 409 && data?.error?.code === "duplicate_name") {
        setDuplicateWarning(data.error.message);
        keyRef.current = crypto.randomUUID();
        return;
      }
      setError(data?.error?.message ?? "Couldn't create the trip. Try again.");
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40" role="dialog" aria-modal="true">
      <div className="w-full max-w-2xl max-h-[92vh] overflow-y-auto rounded-t-2xl bg-white p-4 pb-6 shadow-xl">
        <div className="flex items-center justify-between mb-3">
          <h2 className="font-semibold text-gray-900">New trip</h2>
          <button
            type="button"
            onClick={onClose}
            className="text-gray-500 text-xl leading-none px-2"
            aria-label="Cancel"
          >
            ×
          </button>
        </div>

        <label className="block text-sm font-medium text-gray-700 mb-1">Trip name</label>
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="e.g. Santos family — Cancun"
          className="w-full rounded-lg border border-gray-300 px-3 py-2.5 mb-3"
          maxLength={120}
        />

        <div className="grid grid-cols-2 gap-3 mb-3">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Starts</label>
            <input
              type="date"
              value={departureDate}
              onChange={(e) => setDepartureDate(e.target.value)}
              className="w-full rounded-lg border border-gray-300 px-3 py-2.5"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Ends</label>
            <input
              type="date"
              value={returnDate}
              min={departureDate || undefined}
              onChange={(e) => setReturnDate(e.target.value)}
              className="w-full rounded-lg border border-gray-300 px-3 py-2.5"
            />
          </div>
        </div>

        <p className="text-sm font-medium text-gray-700 mb-1">First traveller (optional)</p>
        <input
          type="text"
          value={travellerName}
          onChange={(e) => setTravellerName(e.target.value)}
          placeholder="Name"
          className="w-full rounded-lg border border-gray-300 px-3 py-2.5 mb-2"
          maxLength={120}
        />
        <input
          type="email"
          value={travellerEmail}
          onChange={(e) => setTravellerEmail(e.target.value)}
          placeholder="Email"
          className="w-full rounded-lg border border-gray-300 px-3 py-2.5 mb-3"
          maxLength={200}
        />

        {travellerEmail.trim() !== "" && (
          <label className="flex items-center gap-2 mb-4 text-sm text-gray-700">
            <input
              type="checkbox"
              checked={sendInvite}
              onChange={(e) => setSendInvite(e.target.checked)}
              className="w-4 h-4"
            />
            Send their access link now
          </label>
        )}

        {duplicateWarning && (
          <div className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 mb-3">
            <p className="text-sm text-amber-900 mb-2">{duplicateWarning}</p>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => save(true)}
                className="rounded-lg bg-primary text-white text-sm font-medium px-3 py-2 disabled:opacity-50"
              >
                Create anyway
              </button>
              <button
                type="button"
                onClick={() => setDuplicateWarning(null)}
                className="rounded-lg border border-gray-300 text-sm font-medium px-3 py-2"
              >
                Change the name
              </button>
            </div>
          </div>
        )}

        {error && (
          <p className="rounded-lg bg-red-50 border border-red-200 text-red-800 text-sm px-3 py-2 mb-3">
            {error}
          </p>
        )}

        <button
          type="button"
          disabled={saving || name.trim() === ""}
          onClick={() => save(false)}
          className="w-full rounded-lg bg-primary text-white font-medium py-3 disabled:opacity-50"
        >
          {saving ? "Creating…" : "Create trip"}
        </button>
      </div>
    </div>
  );
}
