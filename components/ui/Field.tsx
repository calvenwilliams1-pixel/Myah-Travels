import React from "react";

/*
 * UI round 2 (2026-12-01) — the one /m input look: 52px tall,
 * 12px radius, 1px border at ≥3:1 (ui-border-input), 2px accent
 * focus ring, label above, inline danger error. 16px text so
 * Android/iOS never auto-zoom on focus.
 *
 * Desktop admin keeps components/ui/Input + .form-control — this
 * file is /m-only by design.
 */

export const INPUT_CLASSES =
  "h-[52px] w-full rounded-ui border border-ui-border-input bg-surface px-4 font-sans text-ui-body text-ui-text placeholder:text-ui-subtle focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary disabled:opacity-50";

export const TEXTAREA_CLASSES =
  "w-full rounded-ui border border-ui-border-input bg-surface px-4 py-3 font-sans text-ui-body text-ui-text placeholder:text-ui-subtle focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary disabled:opacity-50";

export const SELECT_CLASSES = INPUT_CLASSES;

export const LABEL_CLASSES =
  "block font-sans text-ui-secondary font-medium text-ui-text mb-2";

export const ERROR_CLASSES = "mt-2 font-sans text-ui-secondary text-ui-danger";

export const HELPER_CLASSES = "mt-2 font-sans text-ui-caption text-ui-muted";

interface FieldProps {
  label?: React.ReactNode;
  htmlFor?: string;
  error?: string | null;
  helperText?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}

/** Label + control + inline error/helper, stacked on the 4pt scale. */
export function Field({ label, htmlFor, error, helperText, className = "", children }: FieldProps) {
  return (
    <div className={className}>
      {label != null && (
        <label htmlFor={htmlFor} className={LABEL_CLASSES}>
          {label}
        </label>
      )}
      {children}
      {error ? (
        <p className={ERROR_CLASSES}>{error}</p>
      ) : helperText != null ? (
        <p className={HELPER_CLASSES}>{helperText}</p>
      ) : null}
    </div>
  );
}
