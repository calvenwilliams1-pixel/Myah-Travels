"use client";

/**
 * Change password on the phone (parity fix slice G): same rules
 * as the computer — current password required, 8+ characters,
 * trusted devices ask for a code again after a change.
 */

import React, { useState } from "react";
import { Button } from "@/components/ui/Button";
import { INPUT_CLASSES } from "@/components/ui/Field";
import { useToast } from "@/components/ui/toast/ToastProvider";
import { depthMutation } from "./depth-client";
import { ErrorBanner, FieldError } from "./SettingsBanners";

export function PasswordForm() {
  const { showToast } = useToast();
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string> | undefined>(undefined);

  const canSubmit =
    currentPassword !== "" && newPassword !== "" && confirmPassword !== "" && !busy;

  async function submit() {
    setBusy(true);
    setError(null);
    setFields(undefined);
    const outcome = await depthMutation("/api/m/password", "POST", {
      currentPassword,
      newPassword,
      confirmPassword,
    });
    setBusy(false);
    if (outcome.kind === "error") {
      setError(outcome.message);
      setFields(outcome.fields);
      return;
    }
    setCurrentPassword("");
    setNewPassword("");
    setConfirmPassword("");
    showToast("Password changed.", { variant: "success" });
  }

  return (
    <div>
      {error && <ErrorBanner message={error} />}
      <div className="space-y-4">
        <div>
          <label htmlFor="pw-current" className="text-ui-secondary font-semibold text-ui-text">
            Current password
          </label>
          <input
            id="pw-current"
            type="password"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            autoComplete="current-password"
            className={`${INPUT_CLASSES} mt-2`}
          />
          <FieldError message={fields?.currentPassword} />
        </div>
        <div>
          <label htmlFor="pw-new" className="text-ui-secondary font-semibold text-ui-text">
            New password
          </label>
          <input
            id="pw-new"
            type="password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            autoComplete="new-password"
            className={`${INPUT_CLASSES} mt-2`}
          />
          <p className="text-ui-caption text-ui-muted mt-1">Minimum 8 characters</p>
          <FieldError message={fields?.newPassword} />
        </div>
        <div>
          <label htmlFor="pw-confirm" className="text-ui-secondary font-semibold text-ui-text">
            Confirm new password
          </label>
          <input
            id="pw-confirm"
            type="password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            autoComplete="new-password"
            className={`${INPUT_CLASSES} mt-2`}
          />
          <FieldError message={fields?.confirmPassword} />
        </div>
        <p className="text-ui-secondary text-ui-muted">
          After a change, devices you trusted will ask for your sign-in code
          again next time.
        </p>
        <Button disabled={!canSubmit} onClick={() => void submit()} className="min-h-11 w-full">
          {busy ? "Changing…" : "Change password"}
        </Button>
      </div>
    </div>
  );
}
