"use client";

/**
 * Colours editor (settings surface v1, 2026-11-30): six
 * curated palettes, never freeform hex. Custom colours set on
 * the computer show as a selected "Your colours" row that
 * can't be edited here; picking a palette over them asks
 * first. Sticky preview card uses the real contrast helpers.
 */

import React, { useState } from "react";
import { Check } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { PALETTES } from "@/lib/theme/palettes";
import { isValidHex } from "@/lib/settings/normalize";
import {
  useGroupSave,
  type GroupValues,
  type GroupView,
} from "./settings-client";
import { ConflictBanner, ErrorBanner, FieldError } from "./SettingsBanners";
import { ThemePreviewCard } from "./ThemePreviewCard";

function Swatches({ primary, accent }: { primary: string; accent: string }) {
  const p = isValidHex(primary) ? primary : "#374151";
  const a = isValidHex(accent) ? accent : "#2563EB";
  return (
    <span className="flex -space-x-2 shrink-0" aria-hidden="true">
      <span
        className="h-7 w-7 rounded-full border-2 border-white shadow-sm"
        style={{ backgroundColor: p }}
      />
      <span
        className="h-7 w-7 rounded-full border-2 border-white shadow-sm"
        style={{ backgroundColor: a }}
      />
    </span>
  );
}

export function ColoursEditor({
  initial,
  siteName,
}: {
  initial: GroupView;
  siteName: string;
}) {
  const [savedPalette, setSavedPalette] = useState(String(initial.values.palette ?? "custom"));
  const [savedHexes, setSavedHexes] = useState({
    primary: String(initial.values.primary_color ?? ""),
    accent: String(initial.values.accent_color ?? ""),
  });
  const [selected, setSelected] = useState(String(initial.values.palette ?? "custom"));
  const [pendingReplace, setPendingReplace] = useState<string | null>(null);

  const applyValues = (values: GroupValues) => {
    const palette = String(values.palette ?? "custom");
    setSavedPalette(palette);
    setSelected(palette);
    setSavedHexes({
      primary: String(values.primary_color ?? ""),
      accent: String(values.accent_color ?? ""),
    });
    setPendingReplace(null);
  };

  const { saving, justSaved, conflict, error, fields, save, useLatest, keepMine } =
    useGroupSave("colours", initial, applyValues);

  const isCustom = savedPalette === "custom";
  const previewHexes =
    selected === "custom"
      ? savedHexes
      : (() => {
          const p = PALETTES.find((x) => x.name === selected);
          return p ? { primary: p.primary, accent: p.accent } : savedHexes;
        })();

  const pick = (name: string) => {
    if (isCustom && name !== "custom") {
      setPendingReplace(name);
      return;
    }
    setPendingReplace(null);
    setSelected(name);
  };

  const dirty = selected !== savedPalette;

  const onSave = () => {
    void save(
      { palette: selected },
      {
        undoBody: (previous, newHash) =>
          previous.palette === "custom"
            ? null
            : { baseHash: newHash, palette: String(previous.palette) },
      }
    );
  };

  return (
    <div>
      {conflict && <ConflictBanner onUseLatest={useLatest} onKeepMine={keepMine} />}
      {error && <ErrorBanner message={error} />}

      <div className="sticky top-2 z-10 mb-4">
        <ThemePreviewCard
          primary={previewHexes.primary}
          accent={previewHexes.accent}
          siteName={siteName}
        />
      </div>

      <div className="overflow-hidden rounded-ui-lg border border-ui-border bg-surface shadow-card divide-y divide-ui-border">
        {isCustom && (
          <div
            className="flex items-center gap-3 px-4 py-3 min-h-11"
            aria-current={selected === "custom" ? "true" : undefined}
          >
            <Swatches primary={savedHexes.primary} accent={savedHexes.accent} />
            <span className="flex-1 min-w-0">
              <span className="block text-ui-body font-medium text-ui-text">Your colours</span>
              <span className="block text-ui-secondary text-ui-muted">Set on the computer.</span>
            </span>
            {selected === "custom" && (
              <Check className="h-5 w-5 text-[var(--color-primary-text)] shrink-0" aria-hidden="true" />
            )}
          </div>
        )}
        {PALETTES.map((palette) => {
          const isSelected = selected === palette.name;
          return (
            <button
              key={palette.name}
              type="button"
              onClick={() => pick(palette.name)}
              aria-pressed={isSelected}
              className="flex w-full items-center gap-3 px-4 py-3 min-h-11 text-left hover:bg-ui-canvas focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
            >
              <Swatches primary={palette.primary} accent={palette.accent} />
              <span className="flex-1 min-w-0">
                <span className="block text-ui-body font-medium text-ui-text">{palette.name}</span>
              </span>
              {isSelected && (
                <Check className="h-5 w-5 text-[var(--color-primary-text)] shrink-0" aria-hidden="true" />
              )}
            </button>
          );
        })}
      </div>
      <FieldError message={fields?.palette} />

      {pendingReplace && (
        <div
          role="alertdialog"
          aria-label="Replace your colours?"
          className="rounded-ui-md border border-amber-300 bg-amber-50 px-4 py-3 mt-4"
        >
          <p className="text-ui-secondary font-semibold text-ui-warning">
            This replaces your own colours.
          </p>
          <p className="text-ui-secondary text-amber-800 mt-1">
            Your current colours were set on the computer. Using {pendingReplace} will
            replace them everywhere on the site.
          </p>
          <div className="flex flex-wrap gap-2 mt-3">
            <Button
              size="sm"
              onClick={() => {
                setSelected(pendingReplace);
                setPendingReplace(null);
              }}
            >
              Use {pendingReplace}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setPendingReplace(null)}>
              Keep mine
            </Button>
          </div>
        </div>
      )}

      <div className="fixed bottom-24 inset-x-4 z-50 max-w-[640px] mx-auto">
        <div className="flex items-center gap-3 rounded-ui-lg border border-ui-border bg-surface shadow-card px-4 py-3">
          <Button onClick={onSave} disabled={!dirty || saving} saved={justSaved} className="min-h-11 flex-1">
            {saving ? "Saving…" : "Use these colours"}
          </Button>
          {dirty && !saving && <span className="text-ui-secondary text-ui-muted">Unsaved changes</span>}
        </div>
      </div>
      <div className="h-24" aria-hidden="true" />
    </div>
  );
}
