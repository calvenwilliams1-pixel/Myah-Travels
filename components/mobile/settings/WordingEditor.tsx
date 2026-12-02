"use client";

/**
 * One wording field editor (parity fix slice G): the words a
 * client reads, edited on the phone with the same rules as the
 * desktop studio — character limit, tokens that work here, and
 * "use the standard words" to reset. Saving empty also resets,
 * exactly like desktop.
 */

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { INPUT_CLASSES, TEXTAREA_CLASSES } from "@/components/ui/Field";
import { useToast } from "@/components/ui/toast/ToastProvider";
import { validateWordingValue, WORDING_BY_KEY } from "@/lib/wording/registry";
import { depthMutation } from "./depth-client";
import { ErrorBanner, FieldError } from "./SettingsBanners";

export interface WordingEditorEntry {
  key: string;
  label: string;
  helper: string | null;
  behaviourNote: boolean;
  value: string;
  defaultValue: string;
  hasOverride: boolean;
  maxLength: number;
  multiline: boolean;
  allowedTokens: string[];
  requiredTokens: string[];
  appearsAt: string[];
}

export function WordingEditor({ entry }: { entry: WordingEditorEntry }) {
  const router = useRouter();
  const { showToast } = useToast();
  const [value, setValue] = useState(entry.value);
  const [saved, setSaved] = useState(entry.value);
  const [hasOverride, setHasOverride] = useState(entry.hasOverride);
  const [saving, setSaving] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | undefined>(undefined);

  const registryEntry = WORDING_BY_KEY[entry.key];
  const clientError =
    registryEntry && value.trim() !== ""
      ? validateWordingValue(registryEntry, value)
      : null;
  const dirty = value !== saved;

  async function save(next: string) {
    setSaving(true);
    setError(null);
    setFieldError(undefined);
    const outcome = await depthMutation("/api/m/wording", "PATCH", {
      key: entry.key,
      value: next,
    });
    setSaving(false);
    if (outcome.kind === "error") {
      setError(outcome.message);
      setFieldError(outcome.fields?.value);
      return;
    }
    const savedValue = String(outcome.data.value ?? next);
    setValue(savedValue);
    setSaved(savedValue);
    setHasOverride(outcome.data.hasOverride === true);
    setJustSaved(true);
    setTimeout(() => setJustSaved(false), 2000);
    showToast("Saved.", { variant: "success" });
    router.refresh();
  }

  return (
    <div>
      {error && <ErrorBanner message={error} />}

      <div className="space-y-4">
        <div>
          <label
            htmlFor="wording-value"
            className="text-ui-secondary font-semibold text-ui-text"
          >
            {entry.label}
          </label>
          {entry.multiline ? (
            <textarea
              id="wording-value"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              rows={4}
              className={`${TEXTAREA_CLASSES} mt-2`}
            />
          ) : (
            <input
              id="wording-value"
              type="text"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              autoComplete="off"
              className={`${INPUT_CLASSES} mt-2`}
            />
          )}
          <div className="flex items-baseline justify-between gap-2 mt-1">
            <span className="text-ui-caption text-ui-muted">
              {value.length}/{entry.maxLength}
            </span>
            {hasOverride && (
              <span className="text-ui-caption text-ui-muted">Your words</span>
            )}
          </div>
          <FieldError message={fieldError ?? clientError ?? undefined} />
        </div>

        {entry.helper && (
          <p className="text-ui-secondary text-ui-muted">{entry.helper}</p>
        )}
        {entry.allowedTokens.length > 0 && (
          <p className="text-ui-secondary text-ui-muted">
            You can use{" "}
            {entry.allowedTokens.map((t) => `{${t}}`).join(", ")} —{" "}
            {entry.allowedTokens.length === 1
              ? "it fills in by itself"
              : "they fill in by themselves"}
            .
            {entry.requiredTokens.length > 0 &&
              ` ${entry.requiredTokens.map((t) => `{${t}}`).join(", ")} has to stay in.`}
          </p>
        )}
        {entry.behaviourNote && (
          <p className="text-ui-secondary text-ui-muted">
            Changing these words does not change how the link works.
          </p>
        )}
        <p className="text-ui-secondary text-ui-muted">
          Shows up: {entry.appearsAt.join("; ")}.
        </p>
        <p className="text-ui-secondary text-ui-muted">
          Standard words: “{entry.defaultValue}”
        </p>
      </div>

      <div className="fixed bottom-24 inset-x-4 z-50 max-w-[640px] mx-auto">
        <div className="flex items-center gap-3 rounded-ui-lg border border-ui-border bg-surface shadow-card px-4 py-3">
          <Button
            onClick={() => void save(value)}
            disabled={!dirty || saving || clientError !== null}
            saved={justSaved}
            className="min-h-11 flex-1"
          >
            {saving ? "Saving…" : "Save"}
          </Button>
          {hasOverride && !saving && (
            <Button
              variant="secondary"
              onClick={() => void save("")}
              className="min-h-11"
            >
              Standard words
            </Button>
          )}
        </div>
      </div>
      <div className="h-24" aria-hidden="true" />
    </div>
  );
}
