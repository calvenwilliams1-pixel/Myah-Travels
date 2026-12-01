"use client";

/**
 * Client portals editor (per-portal offline PWA, 2026-12-01):
 * the offline save button label clients see on their trip pages.
 * One field, counter only near the cap, sticky save bar, 409
 * banner, saved toast with Undo — same cycle as the other
 * settings editors.
 */

import React, { useState } from "react";
import { Button } from "@/components/ui/Button";
import { INPUT_CLASSES } from "@/components/ui/Field";
import { codePointLength } from "@/lib/welcome";
import { SETTINGS_CAPS } from "@/lib/settings/normalize";
import {
  useGroupSave,
  type GroupValues,
  type GroupView,
} from "./settings-client";
import { ConflictBanner, ErrorBanner, FieldError } from "./SettingsBanners";

function Counter({ value, cap }: { value: string; cap: number }) {
  const len = codePointLength(value);
  if (len < cap * 0.85) return null;
  return (
    <span
      className={`text-ui-caption ${len > cap ? "text-red-700 font-semibold" : "text-ui-muted"}`}
    >
      {len}/{cap}
    </span>
  );
}

export function PortalEditor({ initial }: { initial: GroupView }) {
  const [label, setLabel] = useState(String(initial.values.portal_install_label ?? ""));
  const [saved, setSaved] = useState(String(initial.values.portal_install_label ?? ""));

  const applyValues = (values: GroupValues) => {
    const next = String(values.portal_install_label ?? "");
    setLabel(next);
    setSaved(next);
  };

  const { saving, justSaved, conflict, error, fields, save, useLatest, keepMine } =
    useGroupSave("portal", initial, applyValues);

  const dirty = label !== saved;

  const onSave = () => {
    void save(
      { portal_install_label: label },
      {
        undoBody: (previous, newHash) => ({
          baseHash: newHash,
          portal_install_label: String(previous.portal_install_label ?? ""),
        }),
      }
    );
  };

  return (
    <div>
      {conflict && <ConflictBanner onUseLatest={useLatest} onKeepMine={keepMine} />}
      {error && <ErrorBanner message={error} />}

      <div className="space-y-6">
        <div>
          <div className="flex items-baseline justify-between gap-2">
            <label htmlFor="portal-install-label" className="text-ui-secondary font-semibold text-ui-text">
              Offline save button label
            </label>
            <Counter value={label} cap={SETTINGS_CAPS.portal_install_label} />
          </div>
          <input
            id="portal-install-label"
            type="text"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="Save this trip to your phone"
            autoComplete="off"
            className={`${INPUT_CLASSES} mt-2`}
          />
          <p className="text-ui-secondary text-ui-muted mt-2">
            Shown on client portals on the button that saves the trip to their phone.
          </p>
          <FieldError message={fields?.portal_install_label} />
        </div>
      </div>

      <div className="fixed bottom-24 inset-x-4 z-50 max-w-[640px] mx-auto">
        <div className="flex items-center gap-3 rounded-ui-lg border border-ui-border bg-surface shadow-card px-4 py-3">
          <Button
            onClick={onSave}
            disabled={!dirty || saving}
            saved={justSaved} className="min-h-11 flex-1"
          >
            {saving ? "Saving…" : "Save"}
          </Button>
          {dirty && !saving && (
            <span className="text-ui-secondary text-ui-muted">Unsaved changes</span>
          )}
        </div>
      </div>
      <div className="h-24" aria-hidden="true" />
    </div>
  );
}
