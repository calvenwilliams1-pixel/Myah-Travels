"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { restoreVersionAction } from "./actions";
import type { PostVersionSource } from "@/lib/posts/versions";

/**
 * Two-step restore (parity fix slice I): the first tap asks in plain
 * words, the second does it. The current words are saved first by
 * the server, so putting a version back can itself be undone.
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
      const result = await restoreVersionAction(
        postId,
        source,
        versionId,
        expectedRevision
      );
      if (!result.ok) {
        setError(result.error);
        setBusy(false);
        return;
      }
      router.push(`/admin/posts/${postId}`);
      router.refresh();
    } catch {
      setError("Something went wrong. Please try again.");
      setBusy(false);
    }
  }

  if (!confirming) {
    return (
      <Button variant="ghost" size="sm" onClick={() => setConfirming(true)}>
        Put back this version
      </Button>
    );
  }

  return (
    <span className="inline-flex flex-col items-start gap-2">
      <span className="text-sm text-gray-700">
        Put back the version from {whenLabel}? Your current words are saved
        first, so you can undo this.
      </span>
      <span className="inline-flex gap-2">
        <Button size="sm" onClick={() => void restore()} isLoading={busy}>
          Put it back
        </Button>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setConfirming(false)}
          disabled={busy}
        >
          Keep current
        </Button>
      </span>
      {error && <span className="text-sm text-red-600">{error}</span>}
    </span>
  );
}
