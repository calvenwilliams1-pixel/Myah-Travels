"use client";

import React, { useMemo, useRef, useState } from "react";
import { X } from "lucide-react";
import { Sheet } from "@/components/ui/Sheet";
import { IconButton } from "@/components/ui/IconButton";
import { TEXTAREA_CLASSES } from "@/components/ui/Field";
import { CTA_PRIMARY } from "@/components/ui/cta-classes";
import { parseBulkLines } from "@/lib/suggestions/parseBulkLines";

const PLACEHOLDER = `08:00-10:00 | Port Disembarkation | Singapore Cruise Port
12:00-13:00 | travel/transfer | Cruise Port -> Oakwood Bencoolen
15:00-16:00 | Hotel Check-in | Oakwood Bencoolen
# Lines starting with # are ignored`;

/**
 * Add several plan items to one day at once (parity fix slice D) —
 * the desktop BulkAddForm, phone-shaped. Same line parser
 * (parseBulkLines), same all-or-nothing save.
 */
export default function BulkAddSheet({
  itineraryId,
  date,
  dateLabel,
  onClose,
  onSaved,
}: {
  itineraryId: number;
  date: string;
  dateLabel: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [raw, setRaw] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const keyRef = useRef(crypto.randomUUID());

  const parsed = useMemo(() => parseBulkLines(raw, date), [raw, date]);
  const segments = parsed.segments;
  const canSave = !saving && segments.length > 0 && parsed.errors.length === 0;

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/m/itineraries/${itineraryId}/bulk`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": keyRef.current,
        },
        body: JSON.stringify({
          date,
          segments: segments.map((s) => ({
            type: s.type,
            startTime: s.startTime || undefined,
            endTime: s.endTime || undefined,
            title: s.title,
            location: s.location || undefined,
            instructions: s.notes || undefined,
            leg: s.leg
              ? {
                  travelMode: s.leg.travelMode,
                  origin: s.leg.origin || undefined,
                  destination: s.leg.destination || undefined,
                  departureAt: s.leg.departureAt || undefined,
                  arrivalAt: s.leg.arrivalAt || undefined,
                  identifier: s.leg.identifier || undefined,
                  reference: s.leg.reference || undefined,
                }
              : undefined,
          })),
        }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok) {
        onSaved();
        return;
      }
      setError(data?.error?.message ?? "Couldn't add those. Check your connection and try again.");
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Sheet
      title={`Add several to ${dateLabel}`}
      trailing={<IconButton icon={X} label="Cancel" onClick={onClose} className="-mr-2" />}
      footer={
        <button type="button" disabled={!canSave} onClick={save} className={CTA_PRIMARY}>
          {saving
            ? "Adding…"
            : `Add ${segments.length} item${segments.length === 1 ? "" : "s"}`}
        </button>
      }
    >
      <p className="font-sans text-ui-secondary text-ui-muted mb-3">
        One item per line: <span className="font-mono text-ui-caption">08:00-10:00 | Name | Place</span>.
        Travel: <span className="font-mono text-ui-caption">07:00-06:25 | travel/flight | SIN -&gt; YVR | AC0020</span>.
      </p>

      <textarea
        value={raw}
        onChange={(e) => setRaw(e.target.value)}
        placeholder={PLACEHOLDER}
        rows={8}
        className={`${TEXTAREA_CLASSES} font-mono text-ui-caption mb-3`}
      />

      {parsed.errors.length > 0 && (
        <div className="rounded-ui bg-ui-danger-bg border border-ui-danger/20 px-3 py-2 mb-3">
          <p className="font-sans text-ui-secondary font-medium text-ui-danger mb-1">
            Fix these lines first:
          </p>
          {parsed.errors.map((e, i) => (
            <p key={i} className="font-sans text-ui-caption text-ui-danger">
              Line {e.line}: {e.reason}
            </p>
          ))}
        </div>
      )}

      {parsed.warnings.length > 0 && (
        <div className="rounded-ui bg-ui-warning-bg border border-ui-warning/30 px-3 py-2 mb-3">
          {parsed.warnings.map((w, i) => (
            <p key={i} className="font-sans text-ui-caption text-ui-warning">
              Line {w.line}: {w.reason}
            </p>
          ))}
        </div>
      )}

      {segments.length > 0 && (
        <div className="space-y-2 mb-3">
          <p className="font-sans text-ui-secondary font-medium text-ui-text">
            Will add {segments.length} item{segments.length === 1 ? "" : "s"}:
          </p>
          {segments.map((s, i) => (
            <div
              key={i}
              className="bg-canvas border border-ui-border rounded-ui px-3 py-2 flex items-baseline gap-2"
            >
              <span className="font-sans text-ui-caption text-ui-muted w-14 shrink-0">
                {s.startTime || "—"}
              </span>
              <span className="font-sans text-ui-secondary text-ui-text">
                {s.title}
                {s.location ? <span className="text-ui-muted"> · {s.location}</span> : null}
              </span>
            </div>
          ))}
        </div>
      )}

      {error && (
        <p className="rounded-ui bg-ui-danger-bg border border-ui-danger/20 text-ui-danger text-ui-secondary px-3 py-2 mb-3">
          Not saved yet. {error}
        </p>
      )}
    </Sheet>
  );
}
