"use client";

import React, { useRef, useState } from "react";
import { X } from "lucide-react";
import { Field, INPUT_CLASSES } from "@/components/ui/Field";
import { IconButton } from "@/components/ui/IconButton";
import { Sheet } from "@/components/ui/Sheet";
import { CTA_PRIMARY } from "@/components/ui/cta-classes";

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
    <Sheet
      title="Add a traveller"
      trailing={<IconButton icon={X} label="Cancel" onClick={onClose} className="-mr-2" />}
      footer={
        <button
          type="button"
          disabled={saving || email.trim() === ""}
          onClick={save}
          className={CTA_PRIMARY}
        >
          {saving ? "Adding…" : "Add traveller"}
        </button>
      }
    >
      <Field label="Name" htmlFor="traveller-name" className="mb-4">
        <input
          id="traveller-name"
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="e.g. Maria Santos"
          className={INPUT_CLASSES}
          maxLength={120}
        />
      </Field>
      <Field label="Email" htmlFor="traveller-email" className="mb-4">
        <input
          id="traveller-email"
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="name@example.com"
          className={INPUT_CLASSES}
          maxLength={200}
        />
      </Field>

      <label className="flex items-center gap-2 mb-4 text-ui-secondary text-ui-text">
        <input
          type="checkbox"
          checked={sendInvite}
          onChange={(e) => setSendInvite(e.target.checked)}
          className="w-4 h-4"
        />
        Send their access link now
      </label>

      {error && (
        <p className="rounded-ui bg-ui-danger-bg border border-ui-danger/20 text-ui-danger text-ui-secondary px-3 py-2 mb-3">
          {error}
        </p>
      )}
    </Sheet>
  );
}
