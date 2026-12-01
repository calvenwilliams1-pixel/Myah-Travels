"use client";

/** Shared banners for the settings editors (2026-11-30). */

import React from "react";
import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/Button";

export function ConflictBanner({
  onUseLatest,
  onKeepMine,
}: {
  onUseLatest: () => void;
  onKeepMine: () => void;
}) {
  return (
    <div
      role="alert"
      className="rounded-ui-md border border-amber-300 bg-amber-50 px-4 py-3 mb-4"
    >
      <p className="flex items-center gap-2 text-ui-secondary font-semibold text-ui-warning">
        <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
        This was changed on another device.
      </p>
      <p className="text-ui-secondary text-amber-800 mt-1">
        Use the latest version, or keep yours and save over it.
      </p>
      <div className="flex flex-wrap gap-2 mt-3">
        <Button variant="secondary" size="sm" onClick={onUseLatest}>
          Use the latest
        </Button>
        <Button variant="ghost" size="sm" onClick={onKeepMine}>
          Keep my changes
        </Button>
      </div>
    </div>
  );
}

export function ErrorBanner({ message }: { message: string }) {
  return (
    <div
      role="alert"
      className="rounded-ui-md border border-ui-danger/40 bg-red-50 px-4 py-3 mb-4 text-ui-secondary text-ui-danger"
    >
      {message}
    </div>
  );
}

export function FieldError({ message }: { message?: string }) {
  if (!message) return null;
  return (
    <p role="alert" className="text-ui-secondary text-red-700 mt-1">
      {message}
    </p>
  );
}
