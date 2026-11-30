"use client";

import React, { useMemo, useState } from "react";
import {
  THEME_PACKS,
  UNIVERSAL_COVER,
  UNIVERSAL_DIVIDER,
  getThemePack,
  parseThemeArt,
  type ThemePackId,
} from "@/lib/theme/packs";
import { getPalette } from "@/lib/theme/palettes";
import ArtPiece from "./ArtPiece";

export interface LookPatch {
  themePack?: string | null;
  themeArt?: Record<string, unknown> | null;
}

/**
 * The "Look" picker: pick a theme pack, then tap art pieces to
 * swap them. Thumbnails are real renders inside their devices
 * (horizon strip / ornament rule) at true proportions, so she
 * sees the result she'll get. No size/opacity/colour controls —
 * taps only (curation consensus 2026-11-29).
 */
export default function LookPicker({
  themePack,
  themeArt,
  onSave,
}: {
  themePack: string | null;
  themeArt: string | null;
  onSave: (patch: LookPatch) => Promise<void> | void;
}) {
  const [saving, setSaving] = useState(false);
  const pack = getThemePack(themePack);
  const art = useMemo(() => parseThemeArt(themeArt), [themeArt]);

  async function save(patch: LookPatch) {
    setSaving(true);
    try {
      await onSave(patch);
    } finally {
      setSaving(false);
    }
  }

  function pickPack(id: string) {
    // Switching packs resets art overrides to the new pack's defaults.
    save({ themePack: id === "" ? null : id, themeArt: null });
  }

  function pickArt(slot: "cover" | "divider", value: string | null) {
    const next: Record<string, unknown> = { v: 1 };
    if (art.cover !== undefined) next.cover = art.cover;
    if (art.divider !== undefined) next.divider = art.divider;
    if (value === null) delete next[slot];
    else next[slot] = value;
    save({ themeArt: next });
  }

  const coverChoice = art.cover ?? null; // null = pack default
  const dividerChoice = art.divider ?? null;
  const palette = pack ? getPalette(pack.paletteName) : null;

  return (
    <div>
      <label className="block text-sm font-medium text-gray-700 mb-2">Look</label>
      <select
        value={themePack ?? ""}
        onChange={(e) => pickPack(e.target.value)}
        disabled={saving}
        className="form-control"
        aria-label="Theme pack"
      >
        <option value="">Classic — no theme art</option>
        {THEME_PACKS.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name} — {p.blurb}
          </option>
        ))}
      </select>

      {!pack && (
        <p className="mt-2 text-xs text-gray-500">
          Pick a look and the trip gets matching colours, fonts and art.
          You can swap the art pieces below — everything is sized and
          placed for you.
        </p>
      )}

      {pack && palette && (
        <div className="mt-4 space-y-5">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-gray-500 mb-2">
              Cover art
            </p>
            <div className="flex flex-wrap gap-2">
              {[...pack.cover, ...UNIVERSAL_COVER].map((id) => (
                <button
                  key={id}
                  type="button"
                  disabled={saving}
                  onClick={() => pickArt("cover", id === pack.defaultCover ? null : id)}
                  aria-pressed={coverChoice === id || (coverChoice === null && id === pack.defaultCover)}
                  className={`relative h-12 w-28 overflow-hidden rounded-md border-2 ${
                    coverChoice === id || (coverChoice === null && id === pack.defaultCover)
                      ? "border-primary"
                      : "border-gray-200"
                  }`}
                  style={{
                    background: `linear-gradient(135deg, ${palette.primary} 0%, ${palette.accent} 140%)`,
                  }}
                  title={id}
                >
                  <span className="absolute inset-x-0 bottom-0 block h-6 text-white">
                    <ArtPiece id={id} slice className="block h-full w-full" />
                  </span>
                </button>
              ))}
              <OffButton
                active={coverChoice === "off"}
                disabled={saving}
                onClick={() => pickArt("cover", "off")}
              />
            </div>
          </div>

          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-gray-500 mb-2">
              Divider art
            </p>
            <div className="flex flex-wrap gap-2">
              {[...pack.divider, ...UNIVERSAL_DIVIDER].map((id) => (
                <button
                  key={id}
                  type="button"
                  disabled={saving}
                  onClick={() => pickArt("divider", id === pack.defaultDivider ? null : id)}
                  aria-pressed={
                    dividerChoice === id ||
                    (dividerChoice === null && id === pack.defaultDivider)
                  }
                  className={`flex h-10 w-28 items-center gap-1.5 rounded-md border-2 bg-white px-2 ${
                    dividerChoice === id ||
                    (dividerChoice === null && id === pack.defaultDivider)
                      ? "border-primary"
                      : "border-gray-200"
                  }`}
                  style={{ color: palette.primary }}
                  title={id}
                >
                  <span className="h-px flex-1 bg-current opacity-40" />
                  <ArtPiece id={id} className="h-6 w-auto max-w-[44px] shrink-0" />
                  <span className="h-px flex-1 bg-current opacity-40" />
                </button>
              ))}
              <OffButton
                active={dividerChoice === "off"}
                disabled={saving}
                onClick={() => pickArt("divider", "off")}
              />
            </div>
          </div>

          <div className="flex items-center justify-between">
            <p className="text-xs text-gray-500">
              Tap a piece to use it. The same divider repeats every day.
              Colours and font come from the look unless you pick your
              own below.
            </p>
            <button
              type="button"
              disabled={saving}
              onClick={() => save({ themeArt: null })}
              className="text-xs font-medium text-primary hover:underline disabled:opacity-50"
            >
              Use the default look
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function OffButton({
  active,
  disabled,
  onClick,
}: {
  active: boolean;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      aria-pressed={active}
      className={`flex h-12 w-16 items-center justify-center rounded-md border-2 bg-white text-xs font-medium text-gray-600 ${
        active ? "border-primary" : "border-gray-200"
      }`}
    >
      Off
    </button>
  );
}

export type { ThemePackId };
