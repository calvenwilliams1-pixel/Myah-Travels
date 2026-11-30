"use client";

import React, { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { X } from "lucide-react";
import { IconButton } from "@/components/ui/IconButton";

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
      <div className="w-full max-w-2xl max-h-[92vh] overflow-y-auto rounded-t-2xl bg-surface p-4 pb-6 shadow-sheet">
        <div className="flex justify-center -mt-1 mb-1" aria-hidden="true">
          <span className="h-1 w-9 rounded-full bg-ui-border-strong" />
        </div>
        <div className="flex items-center justify-between mb-3">
          <h2 className="font-sans text-[15px] font-semibold leading-5 text-ui-text">New trip</h2>
          <IconButton icon={X} label="Cancel" onClick={onClose} className="-mr-2" />
        </div>

        <label className="block font-sans text-sm font-medium text-ui-text mb-1">Trip name</label>
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="e.g. Santos family — Cancun"
          className="w-full rounded-ui border border-ui-border-strong px-3 py-2.5 font-sans text-base text-ui-text bg-surface focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary mb-3"
          maxLength={120}
        />

        <div className="grid grid-cols-2 gap-3 mb-3">
          <div>
            <label className="block font-sans text-sm font-medium text-ui-text mb-1">Starts</label>
            <input
              type="date"
              value={departureDate}
              onChange={(e) => setDepartureDate(e.target.value)}
              className="w-full rounded-ui border border-ui-border-strong px-3 py-2.5 font-sans text-base text-ui-text bg-surface focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary"
            />
          </div>
          <div>
            <label className="block font-sans text-sm font-medium text-ui-text mb-1">Ends</label>
            <input
              type="date"
              value={returnDate}
              min={departureDate || undefined}
              onChange={(e) => setReturnDate(e.target.value)}
              className="w-full rounded-ui border border-ui-border-strong px-3 py-2.5 font-sans text-base text-ui-text bg-surface focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary"
            />
          </div>
        </div>

        <p className="font-sans text-sm font-medium text-ui-text mb-1">First traveller (optional)</p>
        <input
          type="text"
          value={travellerName}
          onChange={(e) => setTravellerName(e.target.value)}
          placeholder="Name"
          className="w-full rounded-ui border border-ui-border-strong px-3 py-2.5 font-sans text-base text-ui-text bg-surface focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary mb-2"
          maxLength={120}
        />
        <input
          type="email"
          value={travellerEmail}
          onChange={(e) => setTravellerEmail(e.target.value)}
          placeholder="Email"
          className="w-full rounded-ui border border-ui-border-strong px-3 py-2.5 font-sans text-base text-ui-text bg-surface focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary mb-3"
          maxLength={200}
        />

        {travellerEmail.trim() !== "" && (
          <label className="flex items-center gap-2 mb-4 text-sm text-ui-text">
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
          <div className="rounded-ui bg-warning/10 border border-warning/30 px-3 py-2 mb-3">
            <p className="text-sm text-amber-900 mb-2">{duplicateWarning}</p>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => save(true)}
                className="rounded-ui bg-primary text-[var(--color-on-primary)] text-sm font-medium px-3 py-2 disabled:opacity-50"
              >
                Create anyway
              </button>
              <button
                type="button"
                onClick={() => setDuplicateWarning(null)}
                className="rounded-ui border border-ui-border-strong text-sm font-medium px-3 py-2"
              >
                Change the name
              </button>
            </div>
          </div>
        )}

        {error && (
          <p className="rounded-ui bg-danger/10 border border-danger/20 text-red-800 text-sm px-3 py-2 mb-3">
            {error}
          </p>
        )}

        <button
          type="button"
          disabled={saving || name.trim() === ""}
          onClick={() => save(false)}
          className="w-full rounded-ui bg-primary text-[var(--color-on-primary)] font-medium py-3 disabled:opacity-50 font-sans min-h-11 transition duration-100 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
        >
          {saving ? "Creating…" : "Create trip"}
        </button>
      </div>
    </div>
  );
}
