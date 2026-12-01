"use client";

import React, { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { X } from "lucide-react";
import { Field, INPUT_CLASSES, LABEL_CLASSES } from "@/components/ui/Field";
import { IconButton } from "@/components/ui/IconButton";
import { Sheet } from "@/components/ui/Sheet";
import { CTA_PRIMARY } from "@/components/ui/cta-classes";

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
    <Sheet
      title="New trip"
      trailing={<IconButton icon={X} label="Cancel" onClick={onClose} className="-mr-2" />}
      footer={
        <button
          type="button"
          disabled={saving || name.trim() === ""}
          onClick={() => save(false)}
          className={CTA_PRIMARY}
        >
          {saving ? "Creating…" : "Create trip"}
        </button>
      }
    >
      <Field label="Trip name" htmlFor="trip-name" className="mb-4">
        <input
          id="trip-name"
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="e.g. Santos family — Cancun"
          className={INPUT_CLASSES}
          maxLength={120}
        />
      </Field>

      <div className="grid grid-cols-2 gap-3 mb-4">
        <Field label="Starts" htmlFor="trip-starts">
          <input
            id="trip-starts"
            type="date"
            value={departureDate}
            onChange={(e) => setDepartureDate(e.target.value)}
            className={INPUT_CLASSES}
          />
        </Field>
        <Field label="Ends" htmlFor="trip-ends">
          <input
            id="trip-ends"
            type="date"
            value={returnDate}
            min={departureDate || undefined}
            onChange={(e) => setReturnDate(e.target.value)}
            className={INPUT_CLASSES}
          />
        </Field>
      </div>

      <p className={LABEL_CLASSES}>First traveller (optional)</p>
      <input
        type="text"
        value={travellerName}
        onChange={(e) => setTravellerName(e.target.value)}
        placeholder="Name"
        aria-label="First traveller name"
        className={`${INPUT_CLASSES} mb-2`}
        maxLength={120}
      />
      <input
        type="email"
        value={travellerEmail}
        onChange={(e) => setTravellerEmail(e.target.value)}
        placeholder="Email"
        aria-label="First traveller email"
        className={`${INPUT_CLASSES} mb-4`}
        maxLength={200}
      />

      {travellerEmail.trim() !== "" && (
        <label className="flex items-center gap-2 mb-4 text-ui-secondary text-ui-text">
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
        <div className="rounded-ui bg-ui-warning-bg border border-ui-warning/30 px-3 py-2 mb-3">
          <p className="text-ui-secondary text-ui-warning mb-2">{duplicateWarning}</p>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={saving}
              onClick={() => save(true)}
              className="rounded-ui bg-primary text-[var(--color-on-primary)] text-ui-secondary font-medium px-3 py-2 disabled:opacity-50 min-h-11 transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              Create anyway
            </button>
            <button
              type="button"
              onClick={() => setDuplicateWarning(null)}
              className="rounded-ui border border-ui-border-strong text-ui-secondary font-medium px-3 py-2 min-h-11 transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              Change the name
            </button>
          </div>
        </div>
      )}

      {error && (
        <p className="rounded-ui bg-ui-danger-bg border border-ui-danger/20 text-ui-danger text-ui-secondary px-3 py-2 mb-3">
          {error}
        </p>
      )}
    </Sheet>
  );
}
