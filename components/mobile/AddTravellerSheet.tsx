"use client";

import React, { useRef, useState } from "react";

export default function AddTravellerSheet({
  portalId,
  onClose,
  onAdded,
}: {
  portalId: number;
  onClose: () => void;
  onAdded: () => void;
}) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [sendInvite, setSendInvite] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const keyRef = useRef(crypto.randomUUID());

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/m/portals/${portalId}/members`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": keyRef.current,
        },
        body: JSON.stringify({
          name: name.trim() || undefined,
          email: email.trim(),
          sendInvite,
        }),
      });
      const data = await res.json().catch(() => null);
      if (res.status === 201) {
        onAdded();
        onClose();
        return;
      }
      setError(data?.error?.message ?? "Couldn't add them. Try again.");
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40" role="dialog" aria-modal="true">
      <div className="w-full max-w-2xl rounded-t-2xl bg-white p-4 pb-6 shadow-xl">
        <div className="flex items-center justify-between mb-3">
          <h2 className="font-semibold text-gray-900">Add a traveller</h2>
          <button
            type="button"
            onClick={onClose}
            className="text-gray-500 text-xl leading-none px-2"
            aria-label="Cancel"
          >
            ×
          </button>
        </div>

        <label className="block text-sm font-medium text-gray-700 mb-1">Name</label>
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="e.g. Maria Santos"
          className="w-full rounded-lg border border-gray-300 px-3 py-2.5 mb-3"
          maxLength={120}
        />
        <label className="block text-sm font-medium text-gray-700 mb-1">Email</label>
        <input
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="name@example.com"
          className="w-full rounded-lg border border-gray-300 px-3 py-2.5 mb-3"
          maxLength={200}
        />

        <label className="flex items-center gap-2 mb-4 text-sm text-gray-700">
          <input
            type="checkbox"
            checked={sendInvite}
            onChange={(e) => setSendInvite(e.target.checked)}
            className="w-4 h-4"
          />
          Send their access link now
        </label>

        {error && (
          <p className="rounded-lg bg-red-50 border border-red-200 text-red-800 text-sm px-3 py-2 mb-3">
            {error}
          </p>
        )}

        <button
          type="button"
          disabled={saving || email.trim() === ""}
          onClick={save}
          className="w-full rounded-lg bg-primary text-white font-medium py-3 disabled:opacity-50"
        >
          {saving ? "Adding…" : "Add traveller"}
        </button>
      </div>
    </div>
  );
}
