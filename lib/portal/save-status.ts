/**
 * Page-side state machine for the portal offline save (bug-hunt
 * pwa R8). The worker reports three terminal outcomes for a save —
 * ready (mct-cache-ready / status reply), failed (mct-cache-failed
 * / status reply carrying saveFailed), or removed-from-device
 * (pwa R11) — and the page adds a fourth: a bounded wait, after
 * which "Saving your trip…" must give up and show the failure
 * state instead of spinning forever (worker died, hung fetch,
 * first launch with no session).
 *
 * Pure reducer so the transitions are unit-testable without a
 * browser: ready always beats a late failure (a good offline copy
 * is never un-readied by a failed re-fill), removed beats
 * everything (a fill that finishes as the member removes the trip
 * must not resurrect it), and a late ready clears a failure (the
 * retry — or a slow fill that outlived the timeout — still wins).
 */

/** Why a save failed. The first four come from the worker; "timeout" is page-side. */
export type SaveFailureReason =
  | "network"
  | "http"
  | "no-precache"
  | "incomplete"
  | "timeout";

export const SAVE_FAILURE_REASONS: readonly SaveFailureReason[] = [
  "network",
  "http",
  "no-precache",
  "incomplete",
  "timeout",
];

export function isSaveFailureReason(value: unknown): value is SaveFailureReason {
  return (
    typeof value === "string" &&
    (SAVE_FAILURE_REASONS as readonly string[]).indexOf(value) !== -1
  );
}

/**
 * How long the page waits in "saving" before showing the failure
 * state. A full fill (wall + itineraries + photos) on slow hotel
 * Wi-Fi can legitimately take tens of seconds, so the bound is
 * generous; it exists to guarantee the spinner always resolves,
 * and a fill that completes after it still flips the card to
 * ready (late ready clears failure).
 */
export const SAVE_TIMEOUT_MS = 60000;

export type SavePhase = "saving" | "ready" | "failed" | "removed";

export interface SaveStatusState {
  phase: SavePhase;
  updatedAt: string | null;
  failReason: SaveFailureReason | null;
}

export const INITIAL_SAVE_STATUS: SaveStatusState = {
  phase: "saving",
  updatedAt: null,
  failReason: null,
};

export interface SaveFailedRecord {
  reason: SaveFailureReason;
  at: string;
}

/** Validate a worker-reported saveFailed record; anything malformed is absent. */
export function parseSaveFailed(raw: unknown): SaveFailedRecord | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as { reason?: unknown; at?: unknown };
  if (!isSaveFailureReason(record.reason)) return null;
  return {
    reason: record.reason,
    at: typeof record.at === "string" ? record.at : "",
  };
}

export type SaveStatusEvent =
  | {
      type: "status-reply";
      ready: boolean;
      optedOut: boolean;
      updatedAt: string | null;
      saveFailed: SaveFailedRecord | null;
    }
  | { type: "cache-ready"; updatedAt: string | null }
  | { type: "itinerary-updated"; updatedAt: string | null }
  | { type: "cache-failed"; reason: SaveFailureReason }
  | { type: "probe"; ready: boolean }
  | { type: "retry" }
  | { type: "timeout" }
  | { type: "removed" }
  | { type: "reenabled" };

export function reduceSaveStatus(
  state: SaveStatusState,
  event: SaveStatusEvent
): SaveStatusState {
  switch (event.type) {
    case "removed":
      // The member's explicit removal (pwa R11) wins over every
      // in-flight outcome, including a fill completing right now.
      return { phase: "removed", updatedAt: null, failReason: null };
    case "reenabled":
      if (state.phase === "ready") return state;
      return { phase: "saving", updatedAt: null, failReason: null };
    case "cache-ready":
      if (state.phase === "removed") return state;
      return {
        phase: "ready",
        updatedAt: event.updatedAt ?? state.updatedAt,
        failReason: null,
      };
    case "itinerary-updated":
      // A background refresh saved a newer itinerary (pwa R9).
      // Only freshness moves, and only for a copy already verified
      // ready — the refresh itself doesn't prove the whole cache
      // complete (mct-cache-ready still owns that), and a removed
      // portal stays removed.
      if (state.phase !== "ready") return state;
      return { ...state, updatedAt: event.updatedAt ?? state.updatedAt };
    case "cache-failed":
      // A good copy already on the device is never un-readied by a
      // failed re-fill, and a removed portal shows no failure UI.
      if (state.phase === "removed" || state.phase === "ready") return state;
      return { phase: "failed", updatedAt: state.updatedAt, failReason: event.reason };
    case "status-reply":
      if (event.optedOut) {
        return { phase: "removed", updatedAt: null, failReason: null };
      }
      if (event.ready) {
        return {
          phase: "ready",
          updatedAt: event.updatedAt ?? state.updatedAt,
          failReason: null,
        };
      }
      if (event.saveFailed) {
        if (state.phase === "ready" || state.phase === "removed") return state;
        return {
          phase: "failed",
          updatedAt: event.updatedAt ?? state.updatedAt,
          failReason: event.saveFailed.reason,
        };
      }
      if (state.phase === "ready" || state.phase === "removed") return state;
      return {
        phase: "saving",
        updatedAt: event.updatedAt ?? state.updatedAt,
        failReason: null,
      };
    case "probe":
      // Direct cache probe (no controlling worker yet): a hit is
      // proof of a saved copy; a miss just means still saving.
      if (state.phase === "removed") return state;
      if (event.ready) {
        return { phase: "ready", updatedAt: state.updatedAt, failReason: null };
      }
      if (state.phase === "ready" || state.phase === "failed") return state;
      return { phase: "saving", updatedAt: state.updatedAt, failReason: null };
    case "retry":
      if (state.phase !== "failed") return state;
      return { phase: "saving", updatedAt: state.updatedAt, failReason: null };
    case "timeout":
      if (state.phase !== "saving") return state;
      return { phase: "failed", updatedAt: state.updatedAt, failReason: "timeout" };
  }
}

/** Plain-words failure copy for travellers (short, calm, no jargon). */
export function saveFailureCopy(reason: SaveFailureReason | null): string {
  if (reason === "no-precache") {
    // The wall came back without its save manifest — the usual
    // cause is an expired sign-in in the installed app, so the
    // fix is re-opening the trip link, not the connection.
    return "We couldn't save your trip for offline use. Open your trip link again, then try again.";
  }
  return "We couldn't save your trip for offline use. Check your connection, then try again.";
}
