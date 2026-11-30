"use client";

import React, { useRef, useState } from "react";
import { X } from "lucide-react";
import { IconButton } from "@/components/ui/IconButton";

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
      <div className="w-full max-w-2xl rounded-t-2xl bg-surface p-4 pb-6 shadow-sheet">
        <div className="flex justify-center -mt-1 mb-1" aria-hidden="true">
          <span className="h-1 w-9 rounded-full bg-ui-border-strong" />
        </div>
        <div className="flex items-center justify-between mb-3">
          <h2 className="font-sans text-[15px] font-semibold leading-5 text-ui-text">Add a traveller</h2>
          <IconButton icon={X} label="Cancel" onClick={onClose} className="-mr-2" />
        </div>

        <label className="block font-sans text-sm font-medium text-ui-text mb-1">Name</label>
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="e.g. Maria Santos"
          className="w-full rounded-ui border border-ui-border-strong px-3 py-2.5 font-sans text-base text-ui-text bg-surface focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary mb-3"
          maxLength={120}
        />
        <label className="block font-sans text-sm font-medium text-ui-text mb-1">Email</label>
        <input
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="name@example.com"
          className="w-full rounded-ui border border-ui-border-strong px-3 py-2.5 font-sans text-base text-ui-text bg-surface focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary mb-3"
          maxLength={200}
        />

        <label className="flex items-center gap-2 mb-4 text-sm text-ui-text">
          <input
            type="checkbox"
            checked={sendInvite}
            onChange={(e) => setSendInvite(e.target.checked)}
            className="w-4 h-4"
          />
          Send their access link now
        </label>

        {error && (
          <p className="rounded-ui bg-danger/10 border border-danger/20 text-red-800 text-sm px-3 py-2 mb-3">
            {error}
          </p>
        )}

        <button
          type="button"
          disabled={saving || email.trim() === ""}
          onClick={save}
          className="w-full rounded-ui bg-primary text-[var(--color-on-primary)] font-medium py-3 disabled:opacity-50 font-sans min-h-11 transition duration-100 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
        >
          {saving ? "Adding…" : "Add traveller"}
        </button>
      </div>
    </div>
  );
}
