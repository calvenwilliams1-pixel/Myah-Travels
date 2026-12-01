"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { mutationFetch } from "@/lib/client/pending-mutations";
import { CTA_DANGER, CTA_PRIMARY, CTA_SECONDARY } from "@/components/ui/cta-classes";

/**
 * Portal lifecycle from the phone (parity fix slice C): archive,
 * delete (soft, restorable) and restore — same semantics as the
 * desktop. Destructive actions get a plain-words confirm first.
 */

async function postLifecycle(
  portalId: number,
  action: "archive" | "restore" | "delete"
): Promise<{ ok: boolean; message?: string }> {
  try {
    const res = await mutationFetch(`/api/m/portals/${portalId}/${action}`, {
      method: "POST",
      headers: { "Idempotency-Key": crypto.randomUUID() },
    });
    if (res.ok) return { ok: true };
    const data = await res.json().catch(() => null);
    return { ok: false, message: data?.error?.message ?? "Couldn't do that. Try again." };
  } catch {
    return { ok: false, message: "Couldn't reach the server. Check your connection and try again." };
  }
}

export function RestorePortalButton({ portalId }: { portalId: number }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function restore() {
    setBusy(true);
    setError(null);
    const r = await postLifecycle(portalId, "restore");
    if (r.ok) {
      router.refresh();
    } else {
      setError(r.message ?? "Couldn't restore it. Try again.");
    }
    setBusy(false);
  }

  return (
    <span className="inline-flex flex-col items-start gap-1">
      <button
        type="button"
        disabled={busy}
        onClick={restore}
        className={`${CTA_SECONDARY} disabled:opacity-50`}
      >
        {busy ? "Restoring…" : "Restore"}
      </button>
      {error && <span className="text-ui-caption text-ui-danger">{error}</span>}
    </span>
  );
}

export default function PortalManageSection({
  portalId,
  portalName,
}: {
  portalId: number;
  portalName: string;
}) {
  const router = useRouter();
  const [confirm, setConfirm] = useState<"archive" | "delete" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(action: "archive" | "delete") {
    setBusy(true);
    setError(null);
    const r = await postLifecycle(portalId, action);
    if (r.ok) {
      router.push("/m/portals");
      router.refresh();
      return;
    }
    setError(r.message ?? "Couldn't do that. Try again.");
    setBusy(false);
    setConfirm(null);
  }

  return (
    <div className="rounded-ui-lg bg-surface border border-ui-border p-4 shadow-card">
      <p className="font-sans font-medium text-ui-text mb-1">Manage this portal</p>
      <p className="text-ui-secondary text-ui-muted mb-3">
        Archiving pauses client access. Deleting hides the portal — you can
        restore it from the Deleted list.
      </p>

      {error && (
        <p className="rounded-ui bg-ui-danger-bg border border-ui-danger/20 text-ui-danger text-ui-secondary px-3 py-2 mb-3">
          {error}
        </p>
      )}

      {confirm === "archive" ? (
        <div className="rounded-ui bg-ui-warning-bg border border-ui-warning/30 px-3 py-2">
          <p className="text-ui-secondary text-ui-warning mb-2">
            Archive “{portalName}”? Clients won&apos;t be able to open it until
            you restore it. Their saved trips stay on their phones.
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void run("archive")}
              className={`${CTA_PRIMARY} disabled:opacity-50`}
            >
              {busy ? "Archiving…" : "Archive portal"}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setConfirm(null)}
              className={CTA_SECONDARY}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : confirm === "delete" ? (
        <div className="rounded-ui bg-ui-danger-bg border border-ui-danger/20 px-3 py-2">
          <p className="text-ui-secondary text-red-900 mb-2">
            Delete “{portalName}”? Clients lose access right away. You can
            restore it from the Deleted list on the Portals screen.
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void run("delete")}
              className={`${CTA_DANGER} disabled:opacity-50`}
            >
              {busy ? "Deleting…" : "Delete portal"}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setConfirm(null)}
              className={CTA_SECONDARY}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setConfirm("archive")}
            className={CTA_SECONDARY}
          >
            Archive portal
          </button>
          <button
            type="button"
            onClick={() => setConfirm("delete")}
            className={CTA_DANGER}
          >
            Delete portal
          </button>
        </div>
      )}
    </div>
  );
}
