"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import type { PostVersionSource } from "@/lib/posts/versions";

/**
 * Two-step restore for the phone (parity fix slice I): first tap
 * asks in plain words, second does it. The server saves the current
 * words first, so putting a version back can itself be undone.
 */
export default function RestoreVersionButton({
  postId,
  source,
  versionId,
  expectedRevision,
  whenLabel,
}: {
  postId: number;
  source: PostVersionSource;
  versionId: number;
  expectedRevision: number;
  whenLabel: string;
}) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function restore() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/m/posts/${postId}/versions/restore`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({ source, versionId, expectedRevision }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setError(
          data?.error?.message ??
            "That version could not be put back. Please try again."
        );
        setBusy(false);
        return;
      }
      router.push(`/m/posts/${postId}`);
      router.refresh();
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
      setBusy(false);
    }
  }

  if (!confirming) {
    return (
      <button
        type="button"
        onClick={() => setConfirming(true)}
        className="inline-flex min-h-11 items-center rounded-ui border border-ui-border bg-surface px-3 py-2 font-sans text-ui-secondary font-medium text-ui-text transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
      >
        Put back this version
      </button>
    );
  }

  return (
    <span className="block">
      <span className="block font-sans text-ui-secondary text-ui-text">
        Put back the version from {whenLabel}? Your current words are saved
        first, so you can undo this.
      </span>
      <span className="mt-2 flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => void restore()}
          className="inline-flex min-h-11 items-center rounded-ui bg-primary px-4 py-2 font-sans text-ui-secondary font-medium text-white transition duration-press hover:bg-primary-dark active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 disabled:opacity-50"
        >
          {busy ? "Putting it back…" : "Put it back"}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => setConfirming(false)}
          className="inline-flex min-h-11 items-center rounded-ui border border-ui-border bg-surface px-4 py-2 font-sans text-ui-secondary font-medium text-ui-text transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50"
        >
          Keep current
        </button>
      </span>
      {error && (
        <span className="mt-2 block font-sans text-ui-secondary text-ui-danger">
          {error}
        </span>
      )}
    </span>
  );
}
