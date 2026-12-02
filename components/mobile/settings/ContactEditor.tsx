"use client";

/**
 * Admin email editor (parity fix slice G): the address site
 * notices go to. Same validation as the computer settings page.
 */

import React, { useState } from "react";
import { Button } from "@/components/ui/Button";
import { INPUT_CLASSES } from "@/components/ui/Field";
import {
  useGroupSave,
  type GroupValues,
  type GroupView,
} from "./settings-client";
import { ConflictBanner, ErrorBanner, FieldError } from "./SettingsBanners";

export function ContactEditor({ initial }: { initial: GroupView }) {
  const [email, setEmail] = useState(String(initial.values.admin_email ?? ""));
  const [saved, setSaved] = useState(String(initial.values.admin_email ?? ""));

  const applyValues = (values: GroupValues) => {
    const next = String(values.admin_email ?? "");
    setEmail(next);
    setSaved(next);
  };

  const { saving, justSaved, conflict, error, fields, save, useLatest, keepMine } =
    useGroupSave("contact", initial, applyValues);

  const dirty = email !== saved;

  const onSave = () => {
    void save(
      { admin_email: email },
      {
        undoBody: (previous, newHash) => ({
          baseHash: newHash,
          admin_email: String(previous.admin_email ?? ""),
        }),
      }
    );
  };

  return (
    <div>
      {conflict && <ConflictBanner onUseLatest={useLatest} onKeepMine={keepMine} />}
      {error && <ErrorBanner message={error} />}

      <div>
        <label htmlFor="admin-email" className="text-ui-secondary font-semibold text-ui-text">
          Admin email
        </label>
        <input
          id="admin-email"
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          autoComplete="email"
          className={`${INPUT_CLASSES} mt-2`}
        />
        <p className="text-ui-secondary text-ui-muted mt-2">
          Site notices go to this address, like new inquiry alerts.
        </p>
        <FieldError message={fields?.admin_email} />
      </div>

      <div className="fixed bottom-24 inset-x-4 z-50 max-w-[640px] mx-auto">
        <div className="flex items-center gap-3 rounded-ui-lg border border-ui-border bg-surface shadow-card px-4 py-3">
          <Button
            onClick={onSave}
            disabled={!dirty || saving}
            saved={justSaved}
            className="min-h-11 flex-1"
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
