"use client";

/**
 * Old suggestions cleanup on the phone (parity fix slice G):
 * names used once and untouched for 90+ days, same list as the
 * computer. Removing one only removes a future suggestion —
 * existing trips are never affected.
 */

import React, { useState } from "react";
import { Sparkles } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { useToast } from "@/components/ui/toast/ToastProvider";
import { depthMutation } from "./depth-client";
import { ErrorBanner } from "./SettingsBanners";

export interface MobileStaleView {
  id: number;
  kind: string;
  canonicalName: string;
  useCount: number;
  lastUsedAt: string;
}

export function StaleEntitiesView({ initial }: { initial: MobileStaleView[] }) {
  const { showToast } = useToast();
  const [entities, setEntities] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<number | null>(null);
  const [confirmAll, setConfirmAll] = useState(false);

  async function prune(body: Record<string, unknown>, done: string) {
    setBusy(true);
    setError(null);
    const outcome = await depthMutation("/api/m/suggestions/stale", "POST", body);
    setBusy(false);
    if (outcome.kind === "error") {
      setError(outcome.message);
      return false;
    }
    if (Array.isArray(outcome.data.entities)) {
      setEntities(outcome.data.entities as MobileStaleView[]);
    }
    showToast(done, { variant: "success" });
    return true;
  }

  if (entities.length === 0) {
    return (
      <div>
        {error && <ErrorBanner message={error} />}
        <EmptyState
          icon={Sparkles}
          title="Nothing to clean up"
          body="Every saved name has been used at least twice or touched recently."
        />
      </div>
    );
  }

  return (
    <div>
      {error && <ErrorBanner message={error} />}
      <p className="text-ui-secondary text-ui-muted mb-3">
        {entities.length} {entities.length === 1 ? "name" : "names"} used once and
        not touched in 90+ days.
      </p>
      <div className="space-y-3">
        {entities.map((e) => (
          <div
            key={e.id}
            className="rounded-ui-lg border border-ui-border bg-surface shadow-card px-4 py-3"
          >
            <p className="text-ui-body font-semibold text-ui-text">{e.canonicalName}</p>
            <p className="text-ui-caption text-ui-muted mt-1">
              {e.kind} · last used {e.lastUsedAt.slice(0, 10)}
            </p>
            {confirmId === e.id ? (
              <Button
                variant="danger"
                disabled={busy}
                onClick={() =>
                  void prune({ id: e.id }, "Removed.").then((ok) => {
                    if (ok) setConfirmId(null);
                  })
                }
                className="min-h-11 mt-2 w-full"
              >
                Yes, remove it
              </Button>
            ) : (
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() => setConfirmId(e.id)}
                className="min-h-11 mt-2"
              >
                Remove…
              </Button>
            )}
          </div>
        ))}
      </div>

      <div className="mt-6">
        {confirmAll ? (
          <Button
            variant="danger"
            disabled={busy}
            onClick={() =>
              void prune({ all: true }, "Cleaned up.").then((ok) => {
                if (ok) setConfirmAll(false);
              })
            }
            className="min-h-11 w-full"
          >
            Yes, remove all {entities.length}
          </Button>
        ) : (
          <Button
            variant="secondary"
            disabled={busy}
            onClick={() => setConfirmAll(true)}
            className="min-h-11 w-full"
          >
            Remove all {entities.length}…
          </Button>
        )}
      </div>
    </div>
  );
}
