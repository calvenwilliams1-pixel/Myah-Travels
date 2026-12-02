"use client";

/**
 * Shared POST/PATCH helper for the settings-depth screens
 * (parity fix slice G): same cycle as settings-client — fresh
 * Idempotency-Key per call, JSON errors surfaced in plain words.
 */

import { mutationFetch } from "@/lib/client/pending-mutations";

export type DepthOutcome =
  | { kind: "ok"; data: Record<string, unknown> }
  | { kind: "error"; message: string; fields?: Record<string, string> };

export async function depthMutation(
  path: string,
  method: "POST" | "PATCH",
  body: Record<string, unknown>
): Promise<DepthOutcome> {
  let res: Response;
  try {
    res = await mutationFetch(path, {
      method,
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": crypto.randomUUID(),
      },
      body: JSON.stringify(body),
    });
  } catch {
    return { kind: "error", message: "Couldn't save. Check your connection and try again." };
  }
  const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (res.ok && data) return { kind: "ok", data };
  const error = data?.error as { message?: string; fields?: Record<string, string> } | undefined;
  return {
    kind: "error",
    message: error?.message ?? "Couldn't save. Please try again.",
    fields: error?.fields,
  };
}
