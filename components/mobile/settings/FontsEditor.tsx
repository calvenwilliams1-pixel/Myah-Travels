"use client";

/**
 * Fonts editor (settings surface v1, 2026-11-30): six curated
 * pairings, each row sampled in its own fonts (the CSS
 * variables are already registered globally; font files load
 * on first use, and a slow font never blocks the screen — the
 * fallback shows until it arrives). Preview card follows the
 * selection.
 */

import React, { useState } from "react";
import { Check } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { FONT_PAIRINGS } from "@/lib/theme/font-pairings";
import {
  useGroupSave,
  type GroupValues,
  type GroupView,
} from "./settings-client";
import { ConflictBanner, ErrorBanner, FieldError } from "./SettingsBanners";
import { ThemePreviewCard } from "./ThemePreviewCard";

export function FontsEditor({
  initial,
  siteName,
  primary,
  accent,
}: {
  initial: GroupView;
  siteName: string;
  primary: string;
  accent: string;
}) {
  const [savedPairing, setSavedPairing] = useState(String(initial.values.pairing ?? "a"));
  const [selected, setSelected] = useState(String(initial.values.pairing ?? "a"));

  const applyValues = (values: GroupValues) => {
    const pairing = String(values.pairing ?? "a");
    setSavedPairing(pairing);
    setSelected(pairing);
  };

  const { saving, conflict, error, fields, save, useLatest, keepMine } =
    useGroupSave("fonts", initial, applyValues);

  const selectedPairing =
    FONT_PAIRINGS.find((p) => p.id === selected) ?? FONT_PAIRINGS[0];
  const dirty = selected !== savedPairing;

  const onSave = () => {
    void save(
      { pairing: selected },
      {
        undoBody: (previous, newHash) => ({
          baseHash: newHash,
          pairing: String(previous.pairing ?? "a"),
        }),
      }
    );
  };

  return (
    <div>
      {conflict && <ConflictBanner onUseLatest={useLatest} onKeepMine={keepMine} />}
      {error && <ErrorBanner message={error} />}

      <div className="sticky top-2 z-10 mb-4">
        <ThemePreviewCard
          primary={primary}
          accent={accent}
          siteName={siteName}
          displayFontVar={selectedPairing.displayVar}
          sansFontVar={selectedPairing.sansVar}
        />
      </div>

      <div className="overflow-hidden rounded-ui-lg border border-ui-border bg-surface shadow-card divide-y divide-ui-border">
        {FONT_PAIRINGS.map((pairing) => {
          const isSelected = selected === pairing.id;
          return (
            <button
              key={pairing.id}
              type="button"
              onClick={() => setSelected(pairing.id)}
              aria-pressed={isSelected}
              className="flex w-full items-center gap-3 px-4 py-3 min-h-[44px] text-left hover:bg-ui-canvas focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
            >
              <span className="flex-1 min-w-0">
                <span
                  className="block text-lg font-semibold text-ui-text truncate"
                  style={{ fontFamily: `var(${pairing.displayVar})` }}
                >
                  {pairing.name}
                </span>
                <span
                  className="block text-sm text-ui-muted truncate"
                  style={{ fontFamily: `var(${pairing.sansVar})` }}
                >
                  {pairing.displayName} &amp; {pairing.sansName} — trips big and small.
                </span>
              </span>
              {isSelected && (
                <Check className="h-5 w-5 text-[var(--color-primary-text)] shrink-0" aria-hidden="true" />
              )}
            </button>
          );
        })}
      </div>
      <FieldError message={fields?.pairing} />

      <div className="fixed bottom-24 inset-x-4 z-50 max-w-2xl mx-auto">
        <div className="flex items-center gap-3 rounded-ui-lg border border-ui-border bg-surface shadow-card px-4 py-3">
          <Button onClick={onSave} disabled={!dirty || saving} className="min-h-[44px] flex-1">
            {saving ? "Saving…" : "Use these fonts"}
          </Button>
          {dirty && !saving && <span className="text-sm text-ui-muted">Unsaved changes</span>}
        </div>
      </div>
      <div className="h-24" aria-hidden="true" />
    </div>
  );
}
