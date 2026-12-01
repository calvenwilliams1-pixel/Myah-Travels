"use client";

import React, { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Plus, X } from "lucide-react";
import { Field, INPUT_CLASSES } from "@/components/ui/Field";
import { Icon } from "@/components/ui/Icon";
import { IconButton } from "@/components/ui/IconButton";
import { Sheet } from "@/components/ui/Sheet";
import { CTA_PRIMARY } from "@/components/ui/cta-classes";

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
        className="w-full inline-flex items-center justify-center gap-2 rounded-ui bg-primary text-[var(--color-on-primary)] font-medium py-3 font-sans min-h-11 transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 mb-4"
      >
        <Icon icon={Plus} size={18} /> New Portal
      </button>

      {open && (
        <Sheet
          title="New portal"
          trailing={
            <IconButton icon={X} label="Cancel" onClick={() => setOpen(false)} className="-mr-2" />
          }
          footer={
            <button
              type="button"
              disabled={saving || name.trim() === ""}
              onClick={save}
              className={CTA_PRIMARY}
            >
              {saving ? "Creating…" : "Create portal"}
            </button>
          }
        >
          <Field label="Trip name" htmlFor="portal-name" className="mb-4">
            <input
              id="portal-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Amalfi Coast — The Millers"
              className={INPUT_CLASSES}
              maxLength={120}
            />
          </Field>

          <div className="grid grid-cols-2 gap-3 mb-4">
            <Field label="Leaves" htmlFor="portal-leaves">
              <input
                id="portal-leaves"
                type="date"
                value={departureDate}
                onChange={(e) => setDepartureDate(e.target.value)}
                className={INPUT_CLASSES}
              />
            </Field>
            <Field label="Returns" htmlFor="portal-returns">
              <input
                id="portal-returns"
                type="date"
                value={returnDate}
                min={departureDate || undefined}
                onChange={(e) => setReturnDate(e.target.value)}
                className={INPUT_CLASSES}
              />
            </Field>
          </div>
          <p className="text-ui-caption text-ui-muted mb-4">
            Dates are optional — you can add them later in Trip Details.
          </p>

          {error && (
            <p className="rounded-ui bg-ui-danger-bg border border-ui-danger/20 text-ui-danger text-ui-secondary px-3 py-2 mb-3">
              {error}
            </p>
          )}
        </Sheet>
      )}
    </>
  );
}
