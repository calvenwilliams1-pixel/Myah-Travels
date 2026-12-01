"use client";

/**
 * Theme preview card (settings surface, 2026-11-30): a small
 * stand-in for the public site header + hero, rendered with the
 * chosen colours/fonts through the SAME contrast helpers the
 * real ThemeProvider uses (imported, never copied), so what
 * Myah sees here is what visitors get. Labelled honestly:
 * "Roughly how it will look".
 */

import React from "react";
import { darkenForTextOnWhite, onColorFor } from "@/lib/theme";
import { isValidHex } from "@/lib/settings/normalize";

const FALLBACK = { primary: "#374151", accent: "#2563EB" };

export function ThemePreviewCard({
  primary,
  accent,
  siteName,
  displayFontVar,
  sansFontVar,
}: {
  primary: string;
  accent: string;
  siteName: string;
  /** CSS var name, e.g. "--font-display-b" (optional). */
  displayFontVar?: string;
  sansFontVar?: string;
}) {
  const p = isValidHex(primary) ? primary : FALLBACK.primary;
  const a = isValidHex(accent) ? accent : FALLBACK.accent;
  const vars = {
    "--color-primary": p,
    "--color-on-primary": onColorFor(p),
    "--color-primary-text": darkenForTextOnWhite(p),
    "--color-accent": a,
    "--color-on-accent": onColorFor(a),
  } as React.CSSProperties;
  const display = displayFontVar ? `var(${displayFontVar})` : undefined;
  const sans = sansFontVar ? `var(${sansFontVar})` : undefined;

  return (
    <div>
      <div
        style={vars}
        className="overflow-hidden rounded-ui-lg border border-ui-border bg-white shadow-card"
        aria-hidden="true"
      >
        <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-gray-100">
          <span
            className="text-ui-row font-semibold truncate"
            style={{
              fontFamily: display,
              color: "var(--color-primary-text)",
            }}
          >
            {siteName || "Your site"}
          </span>
          <span
            className="shrink-0 rounded-full px-3 py-2 text-ui-caption font-semibold"
            style={{
              backgroundColor: "var(--color-primary)",
              color: "var(--color-on-primary)",
              fontFamily: sans,
            }}
          >
            Plan a trip
          </span>
        </div>
        <div className="px-4 py-3">
          <p
            className="text-ui-body font-semibold text-gray-900"
            style={{ fontFamily: display }}
          >
            Trips big and small
          </p>
          <p className="text-ui-secondary text-gray-600 mt-1" style={{ fontFamily: sans }}>
            Stories, guides, and trips planned just for you.
          </p>
          <span
            className="inline-block mt-3 rounded-full px-3 py-1 text-ui-caption font-semibold"
            style={{
              backgroundColor: "var(--color-accent)",
              color: "var(--color-on-accent)",
              fontFamily: sans,
            }}
          >
            New
          </span>
        </div>
      </div>
      <p className="text-ui-caption text-ui-muted mt-2">Roughly how it will look.</p>
    </div>
  );
}
