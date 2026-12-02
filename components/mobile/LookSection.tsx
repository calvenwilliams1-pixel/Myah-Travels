"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import LookPicker, { type LookPatch } from "@/components/theme/LookPicker";
import { mutationFetch } from "@/lib/client/pending-mutations";
import { PALETTES } from "@/lib/theme/palettes";
import { FONT_PAIRINGS, resolveFontPairing } from "@/lib/theme/font-pairings";
import { LABEL_CLASSES, SELECT_CLASSES } from "@/components/ui/Field";
import TimezonePicker from "./TimezonePicker";

/**
 * /m trip-hub "Look" section: theme pack picker (when packs are
 * on) plus, since parity fix slice D, the desktop editor's
 * per-trip colour preset, font pairing and trip timezone — same
 * stored fields, guardrailed pickers only.
 */
export default function LookSection({
  itineraryId,
  themePack,
  themeArt,
  themePreset,
  fontPairing,
  timezone,
  packsEnabled,
}: {
  itineraryId: number;
  themePack: string | null;
  themeArt: string | null;
  themePreset: string | null;
  fontPairing: string | null;
  timezone: string | null;
  packsEnabled: boolean;
}) {
  const router = useRouter();
  const [preset, setPreset] = useState(themePreset);
  const [font, setFont] = useState(fontPairing);
  const [tz, setTz] = useState(timezone);
  const [error, setError] = useState<string | null>(null);

  async function patch(body: Record<string, unknown>) {
    setError(null);
    try {
      const res = await mutationFetch(`/api/m/itineraries/${itineraryId}/theme`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error("save failed");
      router.refresh();
    } catch {
      setError("Couldn't save that. Check your connection and try again.");
    }
  }

  async function onSaveLook(patchBody: LookPatch) {
    await mutationFetch(`/api/m/itineraries/${itineraryId}/theme`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": crypto.randomUUID(),
      },
      body: JSON.stringify(patchBody),
    });
    router.refresh();
  }

  return (
    <div className="rounded-ui-lg border border-ui-border bg-surface p-4 shadow-card">
      {packsEnabled && (
        <LookPicker themePack={themePack} themeArt={themeArt} onSave={onSaveLook} />
      )}

      <div className={packsEnabled ? "mt-6 border-t border-ui-border pt-4" : ""}>
        <label className={LABEL_CLASSES}>Trip colours</label>
        <select
          value={preset ?? ""}
          onChange={(e) => {
            const v = e.target.value === "" ? null : e.target.value;
            setPreset(v);
            patch({ themePreset: v });
          }}
          className={`${SELECT_CLASSES} mb-3`}
        >
          <option value="">Use the site colours</option>
          {PALETTES.map((p) => (
            <option key={p.name} value={p.name}>
              {p.name}
            </option>
          ))}
        </select>
        <p className="font-sans text-ui-caption text-ui-muted -mt-2 mb-3">
          Applies to the whole trip. A part of the trip can use different colours.
        </p>

        <label className={LABEL_CLASSES}>Trip font</label>
        <select
          value={font ?? ""}
          onChange={(e) => {
            const v = e.target.value === "" ? null : e.target.value;
            setFont(v);
            patch({ fontPairing: v });
          }}
          className={`${SELECT_CLASSES} mb-3`}
        >
          <option value="">Same as the site font</option>
          {FONT_PAIRINGS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} — {p.blurb}
            </option>
          ))}
        </select>
        {font && (
          <p
            className="mb-3 text-lg text-ui-text"
            style={{ fontFamily: `var(--font-display-${font})` }}
          >
            This trip in {resolveFontPairing(font).name} — Cancún awaits.
          </p>
        )}
        <p className="font-sans text-ui-caption text-ui-muted -mt-2 mb-3">
          This trip only. Clients see the new font right away.
        </p>

        <TimezonePicker
          label="Trip timezone"
          value={tz}
          onChange={(v) => {
            setTz(v);
            patch({ timezone: v });
          }}
          inheritLabel="Auto — from the first flight"
          helperText="The trip's home timezone. Parts of the trip can use a different one. It decides which day is “today” for clients."
        />

        {error && (
          <p className="rounded-ui bg-ui-danger-bg border border-ui-danger/20 text-ui-danger text-ui-secondary px-3 py-2">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}
