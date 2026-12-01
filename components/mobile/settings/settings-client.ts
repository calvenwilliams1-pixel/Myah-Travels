"use client";

/**
 * Shared save cycle for the phone settings editors (2026-11-30):
 * PATCH with a fresh Idempotency-Key, 409 → banner state, 400 →
 * field errors, success → toast with "See it live" + "Undo"
 * (when the previous values can be restored through the same
 * API). Mirrors the welcome editor's patterns.
 */

import { useCallback, useRef, useState } from "react";
import { mutationFetch } from "@/lib/client/pending-mutations";
import { useToast } from "@/components/ui/toast/ToastProvider";
import type { SettingsGroup } from "@/lib/settings/groups";

export type GroupValues = Record<string, string | number | null>;

export interface GroupView {
  values: GroupValues;
  hash: string;
}

export interface PatchOk {
  values: GroupValues;
  hash: string;
  changed: string[];
  previous: GroupValues;
}

type PatchOutcome =
  | { kind: "ok"; data: PatchOk }
  | { kind: "conflict"; latest: GroupView }
  | { kind: "error"; message: string; fields?: Record<string, string> };

async function patchGroup(
  group: SettingsGroup,
  body: Record<string, unknown>,
  key: string
): Promise<PatchOutcome> {
  let res: Response;
  try {
    res = await mutationFetch(`/api/m/settings/${group}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", "Idempotency-Key": key },
      body: JSON.stringify(body),
    });
  } catch {
    return { kind: "error", message: "Couldn't save. Check your connection and try again." };
  }
  const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (res.ok && data) return { kind: "ok", data: data as unknown as PatchOk };
  if (res.status === 409 && data?.conflict) {
    return { kind: "conflict", latest: data.latest as GroupView };
  }
  const error = data?.error as { message?: string; fields?: Record<string, string> } | undefined;
  return {
    kind: "error",
    message: error?.message ?? "Couldn't save. Please try again.",
    fields: error?.fields,
  };
}

export function useGroupSave(
  group: SettingsGroup,
  initial: GroupView,
  applyValues: (values: GroupValues) => void
) {
  const { showToast } = useToast();
  const [hash, setHash] = useState(initial.hash);
  const [saving, setSaving] = useState(false);
  // UI round 2: brief "Saved" morph on the save button.
  const [justSaved, setJustSaved] = useState(false);
  const justSavedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [conflict, setConflict] = useState<GroupView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string> | null>(null);
  const applyRef = useRef(applyValues);
  applyRef.current = applyValues;

  const runPatch = useCallback(
    async (body: Record<string, unknown>): Promise<PatchOutcome> => {
      setSaving(true);
      setError(null);
      setFields(null);
      const outcome = await patchGroup(group, body, crypto.randomUUID());
      setSaving(false);
      if (outcome.kind === "ok") {
        setHash(outcome.data.hash);
        setConflict(null);
        applyRef.current(outcome.data.values);
        setJustSaved(true);
        if (justSavedTimer.current) clearTimeout(justSavedTimer.current);
        justSavedTimer.current = setTimeout(() => setJustSaved(false), 2000);
      } else if (outcome.kind === "conflict") {
        setConflict(outcome.latest);
      } else {
        setError(outcome.message);
        setFields(outcome.fields ?? null);
      }
      return outcome;
    },
    [group]
  );

  /**
   * Save `body` (without baseHash — it's added here). On success
   * shows the saved toast; `undoBody(previous, newHash)` returns
   * the body that restores the previous values, or null when
   * they can't be restored through this API (e.g. custom
   * colours) — then no Undo is offered.
   */
  const save = useCallback(
    async (
      body: Record<string, unknown>,
      opts?: {
        undoBody?: (previous: GroupValues, newHash: string) => Record<string, unknown> | null;
        onSaved?: (data: PatchOk) => void;
      }
    ) => {
      const outcome = await runPatch({ baseHash: hash, ...body });
      if (outcome.kind !== "ok") return outcome;
      opts?.onSaved?.(outcome.data);
      const undo = opts?.undoBody?.(outcome.data.previous, outcome.data.hash) ?? null;
      showToast("Saved.", {
        variant: "success",
        duration: 8000,
        actions: [
          {
            label: "See it live",
            onClick: () => {
              window.location.href = "/";
            },
          },
          ...(undo
            ? [
                {
                  label: "Undo",
                  onClick: () => {
                    void (async () => {
                      const undone = await runPatch(undo);
                      if (undone.kind === "ok") {
                        showToast("Undone.", { variant: "success" });
                      }
                    })();
                  },
                },
              ]
            : []),
        ],
      });
      return outcome;
    },
    [hash, runPatch, showToast]
  );

  const useLatest = useCallback(() => {
    if (!conflict) return;
    applyRef.current(conflict.values);
    setHash(conflict.hash);
    setConflict(null);
  }, [conflict]);

  const keepMine = useCallback(() => {
    if (!conflict) return;
    setHash(conflict.hash);
    setConflict(null);
  }, [conflict]);

  return { hash, saving, justSaved, conflict, error, fields, save, useLatest, keepMine };
}
