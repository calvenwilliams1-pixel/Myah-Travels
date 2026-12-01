"use client";

import React, { useRef, useState } from "react";
import { X } from "lucide-react";
import { Sheet } from "@/components/ui/Sheet";
import { IconButton } from "@/components/ui/IconButton";
import { INPUT_CLASSES, LABEL_CLASSES, SELECT_CLASSES } from "@/components/ui/Field";
import { CTA_DANGER, CTA_PRIMARY } from "@/components/ui/cta-classes";
import { PALETTES } from "@/lib/theme/palettes";
import TimezonePicker from "./TimezonePicker";
import type { MobileSection } from "@/lib/mobile-api/sections";

export type SectionCardData = MobileSection;

/**
 * Add/edit one part of the trip (a section) from the phone —
 * parity fix slice D. Same fields as the desktop SectionEditor:
 * name, base city, dates, timezone, theme override. Guardrailed:
 * pickers and date inputs only, no free-form design controls.
 */
export default function SectionSheet({
  itineraryId,
  section,
  onClose,
  onSaved,
  onRemoved,
}: {
  itineraryId: number;
  section?: SectionCardData;
  onClose: () => void;
  onSaved: () => void;
  onRemoved: (section: SectionCardData) => void;
}) {
  const editing = !!section;
  const [title, setTitle] = useState(section?.title ?? "");
  const [baseCity, setBaseCity] = useState(section?.baseCity ?? "");
  const [startDate, setStartDate] = useState(section?.startDate ?? "");
  const [endDate, setEndDate] = useState(section?.endDate ?? "");
  const [timezone, setTimezone] = useState<string | null>(section?.timezone ?? null);
  const [themeOverride, setThemeOverride] = useState<string | null>(
    section?.themePresetOverride ?? null
  );
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const keyRef = useRef(crypto.randomUUID());

  const canSave = !saving && title.trim() !== "";

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const body = {
        title: title.trim(),
        baseCity: baseCity.trim() || null,
        startDate: startDate || null,
        endDate: endDate || null,
        timezone,
        themePresetOverride: themeOverride,
      };
      const res = await fetch(
        editing
          ? `/api/m/itineraries/${itineraryId}/sections/${section.id}`
          : `/api/m/itineraries/${itineraryId}/sections`,
        {
          method: editing ? "PATCH" : "POST",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": keyRef.current,
          },
          body: JSON.stringify(body),
        }
      );
      const data = await res.json().catch(() => null);
      if (res.ok) {
        onSaved();
        return;
      }
      setError(data?.error?.message ?? "Couldn't save. Check your connection and try again.");
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!section) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/m/itineraries/${itineraryId}/sections/${section.id}`, {
        method: "DELETE",
        headers: { "Idempotency-Key": crypto.randomUUID() },
      });
      if (res.ok) {
        onRemoved(section);
        return;
      }
      const data = await res.json().catch(() => null);
      setError(data?.error?.message ?? "Couldn't remove it. Try again.");
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet
      title={editing ? "Edit this part of the trip" : "Add part of the trip"}
      trailing={<IconButton icon={X} label="Cancel" onClick={onClose} className="-mr-2" />}
      footer={
        <div className="space-y-2">
          <button type="button" disabled={!canSave} onClick={save} className={CTA_PRIMARY}>
            {saving ? "Saving…" : "Save"}
          </button>
          {editing &&
            (confirmDelete ? (
              <div className="space-y-2">
                <p className="font-sans text-ui-secondary text-ui-text text-center">
                  Remove “{section.title}” and its {section.dayCount} day
                  {section.dayCount === 1 ? "" : "s"} and {section.stayCount} stay
                  {section.stayCount === 1 ? "" : "s"}? This can't be undone.
                </p>
                <button
                  type="button"
                  disabled={busy}
                  onClick={remove}
                  className={CTA_DANGER}
                >
                  {busy ? "Removing…" : "Yes, remove it all"}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  className="w-full font-sans text-ui-secondary font-medium text-[var(--color-primary-text)] min-h-11"
                >
                  Keep it
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmDelete(true)}
                className={CTA_DANGER}
              >
                Remove this part of the trip
              </button>
            ))}
        </div>
      }
    >
      <label className={LABEL_CLASSES}>Name</label>
      <input
        type="text"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        placeholder="e.g. Japan, Cruise, Singapore"
        className={`${INPUT_CLASSES} mb-3`}
        maxLength={120}
      />

      <label className={LABEL_CLASSES}>Base city</label>
      <input
        type="text"
        value={baseCity}
        onChange={(e) => setBaseCity(e.target.value)}
        placeholder="e.g. Yokohama"
        className={`${INPUT_CLASSES} mb-3`}
        maxLength={120}
      />
      <p className="font-sans text-ui-caption text-ui-muted -mt-2 mb-3">
        The main city you're staying in for this part of the trip.
      </p>

      <label className={LABEL_CLASSES}>Starts</label>
      <input
        type="date"
        value={startDate}
        onChange={(e) => setStartDate(e.target.value)}
        className={`${INPUT_CLASSES} mb-3`}
      />

      <label className={LABEL_CLASSES}>Ends</label>
      <input
        type="date"
        value={endDate}
        min={startDate || undefined}
        onChange={(e) => setEndDate(e.target.value)}
        className={`${INPUT_CLASSES} mb-3`}
      />

      <TimezonePicker
        label="Timezone"
        value={timezone}
        onChange={setTimezone}
        inheritLabel="Same as the trip"
        helperText="Set this when this part of the trip is in a different timezone. It decides which day is “today” for clients."
      />

      <label className={LABEL_CLASSES}>Colours for this part (optional)</label>
      <select
        value={themeOverride ?? ""}
        onChange={(e) => setThemeOverride(e.target.value === "" ? null : e.target.value)}
        className={`${SELECT_CLASSES} mb-3`}
      >
        <option value="">Use the trip colours</option>
        {PALETTES.map((p) => (
          <option key={p.name} value={p.name}>
            {p.name}
          </option>
        ))}
      </select>
      <p className="font-sans text-ui-caption text-ui-muted -mt-2 mb-3">
        Leave on “Use the trip colours” unless this part needs a different look.
      </p>

      {error && (
        <p className="rounded-ui bg-ui-danger-bg border border-ui-danger/20 text-ui-danger text-ui-secondary px-3 py-2 mb-3">
          Not saved yet. {error}
        </p>
      )}
    </Sheet>
  );
}
