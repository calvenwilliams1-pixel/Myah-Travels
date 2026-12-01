"use client";

import React, { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { X } from "lucide-react";
import { Sheet } from "@/components/ui/Sheet";
import { IconButton } from "@/components/ui/IconButton";
import { INPUT_CLASSES, LABEL_CLASSES, SELECT_CLASSES } from "@/components/ui/Field";
import { CTA_PRIMARY } from "@/components/ui/cta-classes";

interface PortalOption {
  id: number;
  name: string;
}

/**
 * Use a trip as a template (parity fix slice D) — the desktop
 * Itinerary Library's flow, phone-shaped: pick the trip it goes
 * to, name the copy, land on the new trip. Structure, plan items
 * and stays carry; dates and booking references don't.
 */
export default function UseAsTemplateSheet({
  itineraryId,
  itineraryTitle,
  onClose,
}: {
  itineraryId: number;
  itineraryTitle: string;
  onClose: () => void;
}) {
  const router = useRouter();
  const [portals, setPortals] = useState<PortalOption[] | null>(null);
  const [portalId, setPortalId] = useState<number | null>(null);
  const [title, setTitle] = useState(itineraryTitle + " (copy)");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const keyRef = useRef(crypto.randomUUID());

  useEffect(() => {
    let cancelled = false;
    fetch("/api/m/portals", { headers: { Accept: "application/json" } })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (cancelled) return;
        const list: PortalOption[] = (d?.portals ?? []).map(
          (p: { id: number; name: string }) => ({ id: p.id, name: p.name })
        );
        setPortals(list);
        if (list.length > 0) setPortalId(list[0].id);
      })
      .catch(() => {
        if (!cancelled) setPortals([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function save() {
    if (!portalId || !title.trim()) return;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/m/itineraries/${itineraryId}/duplicate-to-portal`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": keyRef.current,
        },
        body: JSON.stringify({ portalId, title: title.trim() }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.itinerary?.id) {
        router.push(`/m/trips/${data.itinerary.id}`);
        return;
      }
      setError(data?.error?.message ?? "Couldn't make the copy. Try again.");
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Sheet
      title="Use as template"
      trailing={<IconButton icon={X} label="Cancel" onClick={onClose} className="-mr-2" />}
      footer={
        <button
          type="button"
          disabled={saving || !portalId || !title.trim()}
          onClick={save}
          className={CTA_PRIMARY}
        >
          {saving ? "Copying…" : "Create copy"}
        </button>
      }
    >
      <p className="font-sans text-ui-secondary text-ui-muted mb-3">
        Makes a fresh copy of “{itineraryTitle}”. The plan and stays carry over; dates and
        booking references don't.
      </p>

      <label className={LABEL_CLASSES}>Copy it to</label>
      <select
        value={portalId ?? ""}
        onChange={(e) => setPortalId(Number(e.target.value))}
        className={`${SELECT_CLASSES} mb-3`}
      >
        {portals === null && <option value="">Loading…</option>}
        {portals !== null && portals.length === 0 && <option value="">No trips available</option>}
        {(portals ?? []).map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>

      <label className={LABEL_CLASSES}>Name for the copy</label>
      <input
        type="text"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        className={`${INPUT_CLASSES} mb-3`}
        maxLength={120}
      />

      {error && (
        <p className="rounded-ui bg-ui-danger-bg border border-ui-danger/20 text-ui-danger text-ui-secondary px-3 py-2 mb-3">
          {error}
        </p>
      )}
    </Sheet>
  );
}
