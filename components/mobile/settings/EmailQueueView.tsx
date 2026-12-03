"use client";

/**
 * Email queue on the phone (parity fix slice G): counts, the
 * failed list, and retry-all — the desktop email page, phone
 * shaped. Read-only plus retry; sending still runs on its own.
 */

import React, { useState } from "react";
import { MailCheck } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { useToast } from "@/components/ui/toast/ToastProvider";
import { depthMutation } from "./depth-client";
import { ErrorBanner } from "./SettingsBanners";

export interface MobileEmailQueueView {
  counts: { pending: number; processing: number; sent: number; failed: number; expired: number };
  failed: {
    id: number;
    toEmail: string;
    subject: string;
    attempts: number;
    errorMessage: string | null;
    createdAt: string | null;
  }[];
}

const CARDS: { key: keyof MobileEmailQueueView["counts"]; label: string; hint: string }[] = [
  { key: "pending", label: "Pending", hint: "Waiting to be sent" },
  { key: "processing", label: "Processing", hint: "Being sent right now" },
  { key: "sent", label: "Sent", hint: "Sent on its way" },
  { key: "failed", label: "Failed", hint: "Didn't go through after 3 tries" },
  { key: "expired", label: "Expired", hint: "Sat too long — not sent late" },
];

export function EmailQueueView({ initial }: { initial: MobileEmailQueueView }) {
  const { showToast } = useToast();
  const [queue, setQueue] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function retry() {
    setBusy(true);
    setError(null);
    const outcome = await depthMutation("/api/m/email-queue", "POST", {});
    setBusy(false);
    if (outcome.kind === "error") {
      setError(outcome.message);
      return;
    }
    setQueue({
      counts: outcome.data.counts as MobileEmailQueueView["counts"],
      failed: outcome.data.failed as MobileEmailQueueView["failed"],
    });
    showToast(String(outcome.data.message ?? "Done."), { variant: "success" });
  }

  return (
    <div>
      {error && <ErrorBanner message={error} />}
      <div className="grid grid-cols-2 gap-3">
        {CARDS.map((card) => (
          <div
            key={card.key}
            className="rounded-ui-lg border border-ui-border bg-surface shadow-card px-4 py-3"
          >
            <p className="text-ui-caption text-ui-muted">{card.label}</p>
            <p className="text-ui-title font-semibold text-ui-text">
              {queue.counts[card.key]}
            </p>
            <p className="text-ui-caption text-ui-muted mt-1">{card.hint}</p>
          </div>
        ))}
      </div>

      <p className="text-ui-secondary font-semibold text-ui-text mt-6 mb-2">
        Failed emails
      </p>
      {queue.failed.length === 0 ? (
        <EmptyState
          icon={MailCheck}
          title="Nothing failed"
          body="Every email has gone out or is still trying."
          size="sm"
        />
      ) : (
        <div>
          <Button disabled={busy} onClick={() => void retry()} className="min-h-11 w-full mb-3">
            {busy ? "Sending back…" : "Retry all failed"}
          </Button>
          <div className="space-y-3">
            {queue.failed.map((email) => (
              <div
                key={email.id}
                className="rounded-ui-lg border border-ui-border bg-surface shadow-card px-4 py-3"
              >
                <p className="text-ui-body font-semibold text-ui-text">{email.toEmail}</p>
                <p className="text-ui-secondary text-ui-muted mt-1">{email.subject}</p>
                <p className="text-ui-caption text-ui-muted mt-1">
                  {email.attempts} {email.attempts === 1 ? "try" : "tries"}
                  {email.createdAt ? ` · queued ${email.createdAt.slice(0, 10)}` : ""}
                </p>
                {email.errorMessage && (
                  <p className="text-ui-caption text-red-700 mt-1">{email.errorMessage}</p>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
