"use client";

import React, { useCallback, useEffect, useReducer, useState } from "react";
import {
  readOfflineRemoved,
  writeOfflineRemoved,
} from "@/lib/portal/offline-optout";
import {
  INITIAL_SAVE_STATUS,
  SAVE_TIMEOUT_MS,
  isSaveFailureReason,
  parseSaveFailed,
  reduceSaveStatus,
  saveFailureCopy,
} from "@/lib/portal/save-status";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

/** Installed-app detection: display-mode standalone, or iOS's legacy flag. */
export function isStandalone(): boolean {
  if (typeof window === "undefined") return false;
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as unknown as { standalone?: boolean }).standalone === true
  );
}

/** Third-party iOS browsers: WebKit shells that still can't install PWAs. */
const IOS_THIRD_PARTY_BROWSER = /CriOS|FxiOS|EdgiOS|OPiOS|DuckDuckGo/i;

/** In-app webviews (Gmail, WhatsApp, Messenger…) can't install PWAs. */
const IN_APP_BROWSER = /FBAN|FBAV|Instagram|WhatsApp|Line\/|MicroMessenger|; wv\)|GSA\//i;

export type IOSInstallKind = "safari" | "needs-safari" | "none";

/**
 * Which install guidance an iOS visitor can actually follow (pwa R10).
 *
 * Only Safari proper can Add to Home Screen. Safari proper always
 * carries both `Version/` and `Safari/` and none of the third-party
 * or in-app tokens. Everything else on an iOS device — Chrome,
 * Firefox, Edge, Opera, DuckDuckGo, and in-app webviews (which drop
 * `Safari/` or `Version/`) — cannot install, so it gets plain
 * open-in-Safari guidance instead of steps that can't work.
 * Conservative by design: when unsure, generic guidance beats wrong
 * guidance. Installed (standalone) visitors never reach this — the
 * standalone branch returns first, which also covers the home-screen
 * app's webview-shaped UA.
 */
export function classifyIOSInstall(
  ua: string,
  opts: { platform?: string; maxTouchPoints?: number } = {}
): IOSInstallKind {
  const iosDevice =
    /iPhone|iPad|iPod/i.test(ua) ||
    // iPadOS in desktop-site mode reports a Macintosh UA; touch
    // points separate a real iPad from a Mac (Macs report 0).
    (opts.platform === "MacIntel" && (opts.maxTouchPoints ?? 0) > 1);
  if (!iosDevice) return "none";
  const safariProper =
    /Version\//i.test(ua) &&
    /Safari\//i.test(ua) &&
    !IOS_THIRD_PARTY_BROWSER.test(ua) &&
    !IN_APP_BROWSER.test(ua);
  return safariProper ? "safari" : "needs-safari";
}

export function currentIOSInstallKind(): IOSInstallKind {
  if (typeof navigator === "undefined") return "none";
  return classifyIOSInstall(navigator.userAgent, {
    platform: navigator.platform,
    maxTouchPoints: navigator.maxTouchPoints,
  });
}

export function isIOS(): boolean {
  return currentIOSInstallKind() !== "none";
}

export function isInAppBrowser(): boolean {
  if (typeof navigator === "undefined") return false;
  return IN_APP_BROWSER.test(navigator.userAgent);
}

export function isIOSSafari(): boolean {
  return currentIOSInstallKind() === "safari";
}

/** "just now / Xm ago / Xh ago / <date>" for the saved-offline chip. */
export function relativeTime(iso: string | null): string {
  if (!iso) return "";
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return "";
  const diffMs = Date.now() - then;
  const minutes = Math.floor(diffMs / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  // Locale pinned (pass3 R1): same server/client agreement rule as
  // the glance/banner dates — never format render output in the
  // runtime's ambient locale.
  return new Date(then).toLocaleDateString("en-CA", {
    month: "short",
    day: "numeric",
  });
}

function readFlag(key: string): boolean {
  try {
    return localStorage.getItem(key) != null;
  } catch {
    return false;
  }
}

function writeFlag(key: string): void {
  try {
    localStorage.setItem(key, "1");
  } catch {
    // Private mode etc.: the card just reappears next visit.
  }
}

// Save state (saving / ready / failed / removed) lives in the
// pure reducer in lib/portal/save-status (pwa R8): the worker
// reports ready/failed/removed, and a page-side timeout bounds
// the saving state so the spinner always resolves.

/**
 * Install / offline-ready card at the top of the portal wall.
 *
 * - Installed (standalone): "Saved offline" chip once the worker
 *   confirms the cache, with a remove-from-device escape hatch.
 * - Android/Chrome: native install prompt behind the label button.
 * - iOS Safari: 3-step Share → Add to Home Screen sheet.
 * - iOS non-Safari (third-party browsers + in-app webviews):
 *   open-in-Safari guidance + copy link (pwa R10).
 * - Departure within 7 days and not yet saved: a nudge banner
 *   above the card (separately dismissible).
 */
export default function PortalInstallCard({
  label,
  slug,
  portalId,
  departureDate,
  serverNow,
}: {
  label: string;
  slug: string;
  portalId: number;
  departureDate: string | null;
  /** Server render instant (ISO). First paint evaluates the
   * pre-departure nudge against it (the same value SSR used); the
   * mount effect then switches to the device clock (pass3 R1 —
   * mirrors the glance's serverNow pattern). */
  serverNow?: string;
}) {
  const [standalone, setStandalone] = useState(false);
  const [deferred, setDeferred] = useState<BeforeInstallPromptEvent | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [nudgeDismissed, setNudgeDismissed] = useState(false);
  const [installedFlag, setInstalledFlag] = useState(false);
  const [showIOSSheet, setShowIOSSheet] = useState(false);
  const [saveStatus, dispatchSave] = useReducer(
    reduceSaveStatus,
    INITIAL_SAVE_STATUS
  );
  const [copied, setCopied] = useState(false);
  // iOS install kind is read from navigator, which the server does
  // not have: first paint must be the server's "none" (pass3 R1 —
  // reading it during render made iOS first renders disagree with
  // SSR structurally). The mount effect sets the real kind.
  const [iosKind, setIosKind] = useState<IOSInstallKind>("none");
  // Clock for the pre-departure nudge: server instant for first
  // paint, device clock after mount (see serverNow prop).
  const [nowMs, setNowMs] = useState(() => {
    const t = serverNow ? Date.parse(serverNow) : NaN;
    return Number.isNaN(t) ? Date.now() : t;
  });

  const wallUrl = `/portal/${slug}`;

  const postToWorker = useCallback((message: Record<string, unknown>) => {
    const controller = navigator.serviceWorker?.controller;
    if (controller) {
      controller.postMessage(message);
      return;
    }
    // No controlling worker yet (first visit, just updated): the
    // active worker still receives it, and the page-side opt-out
    // flag covers the gap until the worker syncs.
    navigator.serviceWorker?.ready
      .then((reg) => reg.active?.postMessage(message))
      .catch(() => {});
  }, []);

  const askStatus = useCallback(() => {
    const controller = navigator.serviceWorker?.controller;
    if (controller) {
      controller.postMessage({ type: "mct-status", slug });
      return;
    }
    // Removed from this device: never probe the caches for a
    // portal the member removed (pwa R11).
    if (readOfflineRemoved(slug)) {
      dispatchSave({ type: "removed" });
      return;
    }
    // No controlling worker yet: fall back to a direct cache probe.
    if ("caches" in window) {
      caches
        .match(wallUrl)
        .then((hit) => dispatchSave({ type: "probe", ready: !!hit }))
        .catch(() => {});
    }
  }, [slug, wallUrl]);

  useEffect(() => {
    setIosKind(currentIOSInstallKind());
    setNowMs(Date.now());
    setStandalone(isStandalone());
    setDismissed(readFlag(`mct-install-dismissed-${slug}`));
    setNudgeDismissed(readFlag(`mct-nudge-dismissed-${slug}`));
    setInstalledFlag(readFlag(`mct-installed-${slug}`));
    if (readOfflineRemoved(slug)) dispatchSave({ type: "removed" });

    const onPrompt = (e: Event) => {
      e.preventDefault();
      setDeferred(e as BeforeInstallPromptEvent);
    };
    window.addEventListener("beforeinstallprompt", onPrompt);

    const onSwMessage = (event: MessageEvent) => {
      const data = event.data as {
        type?: string;
        slug?: string;
        ready?: boolean;
        optedOut?: boolean;
        updatedAt?: string | null;
        saveFailed?: unknown;
        reason?: unknown;
      } | null;
      if (!data || data.slug !== slug) return;
      if (data.type === "mct-status-reply") {
        const removed = !!data.optedOut;
        if (removed) writeOfflineRemoved(slug, true);
        dispatchSave({
          type: "status-reply",
          ready: !!data.ready,
          optedOut: removed,
          updatedAt: data.updatedAt ?? null,
          saveFailed: parseSaveFailed(data.saveFailed),
        });
      }
      if (data.type === "mct-cache-failed") {
        dispatchSave({
          type: "cache-failed",
          reason: isSaveFailureReason(data.reason) ? data.reason : "incomplete",
        });
      }
    };
    navigator.serviceWorker?.addEventListener("message", onSwMessage);

    const onReady = (event: Event) => {
      const detail = (event as CustomEvent<{ slug?: string; updatedAt?: string | null }>).detail;
      if (detail?.slug !== slug) return;
      dispatchSave({
        type: "cache-ready",
        updatedAt: detail.updatedAt ?? new Date().toISOString(),
      });
    };
    window.addEventListener("mct-cache-ready", onReady);

    const onItineraryUpdated = (event: Event) => {
      const detail = (event as CustomEvent<{ slug?: string; updatedAt?: string | null }>).detail;
      if (detail?.slug !== slug) return;
      dispatchSave({
        type: "itinerary-updated",
        updatedAt: detail.updatedAt ?? null,
      });
    };
    window.addEventListener("mct-itinerary-updated", onItineraryUpdated);

    const onFailed = (event: Event) => {
      const detail = (event as CustomEvent<{ slug?: string; reason?: unknown }>).detail;
      if (detail?.slug !== slug) return;
      dispatchSave({
        type: "cache-failed",
        reason: isSaveFailureReason(detail.reason) ? detail.reason : "incomplete",
      });
    };
    window.addEventListener("mct-cache-failed", onFailed);

    askStatus();

    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      navigator.serviceWorker?.removeEventListener("message", onSwMessage);
      window.removeEventListener("mct-cache-ready", onReady);
      window.removeEventListener("mct-itinerary-updated", onItineraryUpdated);
      window.removeEventListener("mct-cache-failed", onFailed);
    };
  }, [slug, askStatus]);

  // Bounded wait (pwa R8): if no terminal status lands while
  // saving — worker died, hung fetch, no session on first launch
  // — leave the saving state for the failure state. A fill that
  // completes later still flips the card to ready.
  useEffect(() => {
    if (saveStatus.phase !== "saving") return;
    const timer = setTimeout(
      () => dispatchSave({ type: "timeout" }),
      SAVE_TIMEOUT_MS
    );
    return () => clearTimeout(timer);
  }, [saveStatus.phase]);

  const ready = saveStatus.phase === "ready";
  const optedOut = saveStatus.phase === "removed";

  const dismissCard = () => {
    writeFlag(`mct-install-dismissed-${slug}`);
    setDismissed(true);
  };

  const dismissNudge = () => {
    writeFlag(`mct-nudge-dismissed-${slug}`);
    setNudgeDismissed(true);
  };

  const markInstalled = () => {
    writeFlag(`mct-installed-${slug}`);
    setInstalledFlag(true);
    setShowIOSSheet(false);
  };

  const removeFromDevice = () => {
    // Sticky removal (pwa R11): record the choice page-side first
    // (covers taps with no controlling worker), tell the worker
    // to purge + tombstone, and tell the server this device no
    // longer holds the trip so the admin view stops showing the
    // member as offline-ready.
    writeOfflineRemoved(slug, true);
    postToWorker({ type: "mct-remove-portal", slug });
    fetch("/api/portal/offline-ready", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ portalId, offlineReady: false }),
      keepalive: true,
    }).catch(() => {});
    dispatchSave({ type: "removed" });
  };

  const enableOffline = () => {
    // The only way back (pwa R11): an explicit member tap clears
    // both opt-out copies and refills. The offline-ready beacon
    // stamps again when the worker reports the cache complete.
    writeOfflineRemoved(slug, false);
    postToWorker({ type: "mct-enable-offline", slug });
    dispatchSave({ type: "reenabled" });
  };

  const retrySave = () => {
    // Failure recovery (pwa R8): back to saving (which re-arms
    // the timeout) and ask the worker to run the fill again. A
    // verified fill clears the failure and stamps readiness via
    // the usual mct-cache-ready beacon.
    dispatchSave({ type: "retry" });
    postToWorker({ type: "mct-precache", slug });
  };

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
    } catch {
      // Clipboard denied: nothing else to offer in a webview.
    }
  };

  // Pre-departure nudge: within 7 days, not past, not yet saved.
  // Never nag a member who removed the trip from this device.
  let showNudge = false;
  if (departureDate && !ready && !optedOut && !nudgeDismissed && !standalone) {
    const departure = Date.parse(departureDate + "T00:00:00Z");
    if (!Number.isNaN(departure)) {
      const today = Date.parse(new Date(nowMs).toISOString().slice(0, 10) + "T00:00:00Z");
      const daysUntil = Math.round((departure - today) / 86400000);
      showNudge = daysUntil >= 0 && daysUntil <= 7;
    }
  }

  const nudge = showNudge ? (
    <div className="mb-4 flex items-start gap-3 rounded-lg border border-primary/20 bg-primary/5 p-4">
      <p className="flex-1 text-sm text-gray-800">
        Heading out soon? Save this trip to your phone while you have Wi-Fi so
        it works offline.
      </p>
      <button
        type="button"
        aria-label="Dismiss"
        onClick={dismissNudge}
        className="shrink-0 rounded px-2 py-0.5 text-gray-600 hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
      >
        ×
      </button>
    </div>
  ) : null;

  // Installed app: saved-offline chip, saving state, or the
  // removed-from-device state with its explicit way back (pwa R11).
  if (standalone) {
    return (
      <div>
        {optedOut ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-primary/20 bg-primary/5 px-4 py-3">
            <span className="text-sm font-medium text-gray-900">
              Removed from this device
            </span>
            <button
              type="button"
              onClick={enableOffline}
              className="text-xs text-gray-500 underline hover:text-gray-700"
            >
              Save offline again
            </button>
          </div>
        ) : ready ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-primary/20 bg-primary/5 px-4 py-3">
            <span className="text-sm font-medium text-gray-900">
              Saved offline
              {saveStatus.updatedAt ? ` · updated ${relativeTime(saveStatus.updatedAt)}` : ""}
            </span>
            <button
              type="button"
              onClick={removeFromDevice}
              className="text-xs text-gray-500 underline hover:text-gray-700"
            >
              Remove from this device
            </button>
          </div>
        ) : saveStatus.phase === "failed" ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-primary/20 bg-primary/5 px-4 py-3">
            <span className="text-sm text-gray-700">
              {saveFailureCopy(saveStatus.failReason)}
            </span>
            <button
              type="button"
              onClick={retrySave}
              className="text-xs text-gray-500 underline hover:text-gray-700"
            >
              Try again
            </button>
          </div>
        ) : (
          <div className="rounded-lg border border-primary/20 bg-primary/5 px-4 py-3">
            <span className="text-sm text-gray-700">Saving your trip…</span>
          </div>
        )}
      </div>
    );
  }

  if (dismissed || installedFlag) return nudge;

  // Nothing actionable on this browser: not iOS and no deferred
  // prompt (desktop, or Android before the prompt fires). The
  // nudge may still show. Dismissal above still wins on iOS.
  if (!deferred && iosKind === "none") return nudge;

  return (
    <div>
      {nudge}
      <div className="relative rounded-lg border border-primary/20 bg-primary/5 p-4">
        <button
          type="button"
          aria-label="Dismiss"
          onClick={dismissCard}
          className="absolute right-2 top-2 rounded px-2 py-0.5 text-gray-500 hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          ×
        </button>

        {iosKind === "needs-safari" ? (
          <div>
            <p className="mb-3 pr-8 text-sm text-gray-800">
              To save this trip offline, open this page in Safari, then tap
              Share → Add to Home Screen.
            </p>
            <button
              type="button"
              onClick={copyLink}
              className="inline-flex min-h-11 items-center rounded-lg bg-primary px-4 py-2 text-sm font-medium text-white hover:bg-primary-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              {copied ? "Link copied" : "Copy link"}
            </button>
          </div>
        ) : iosKind === "safari" ? (
          <div>
            <p className="mb-3 pr-8 text-sm text-gray-800">
              Save this trip to your home screen so it works offline, even
              without signal.
            </p>
            <button
              type="button"
              onClick={() => setShowIOSSheet(true)}
              className="inline-flex min-h-11 items-center rounded-lg bg-primary px-4 py-2 text-sm font-medium text-white hover:bg-primary-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              {label}
            </button>
          </div>
        ) : (
          <div>
            <p className="mb-3 pr-8 text-sm text-gray-800">
              Save this trip to your home screen so it works offline, even
              without signal.
            </p>
            <button
              type="button"
              onClick={async () => {
                if (!deferred) return;
                await deferred.prompt();
                const choice = await deferred.userChoice;
                setDeferred(null);
                if (choice.outcome === "accepted") markInstalled();
              }}
              className="inline-flex min-h-11 items-center rounded-lg bg-primary px-4 py-2 text-sm font-medium text-white hover:bg-primary-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              {label}
            </button>
          </div>
        )}
      </div>

      {showIOSSheet && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center"
          role="dialog"
          aria-modal="true"
          aria-label="Add to Home Screen"
        >
          <div className="w-full max-w-md rounded-t-2xl bg-white p-5 shadow-xl sm:rounded-2xl">
            <p className="mb-4 text-base font-semibold text-gray-900">
              Add this trip to your home screen
            </p>
            <ol className="space-y-4 text-sm text-gray-800">
              <li className="flex items-start gap-3">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary/10 font-semibold text-primary">
                  1
                </span>
                <span>
                  Tap the Share button
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 24 24"
                    className="mx-1 inline h-5 w-5 align-text-bottom text-primary"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M12 3v13" />
                    <path d="m7 8 5-5 5 5" />
                    <path d="M5 13v7a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-7" />
                  </svg>
                  at the bottom of Safari.
                </span>
              </li>
              <li className="flex items-start gap-3">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary/10 font-semibold text-primary">
                  2
                </span>
                <span>Scroll down and tap “Add to Home Screen”.</span>
              </li>
              <li className="flex items-start gap-3">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary/10 font-semibold text-primary">
                  3
                </span>
                <span>Tap “Add”. Your trip will be on your home screen.</span>
              </li>
            </ol>
            <div className="mt-5 flex gap-3">
              <button
                type="button"
                onClick={markInstalled}
                className="inline-flex min-h-11 flex-1 items-center justify-center rounded-lg bg-primary px-4 py-2 text-sm font-medium text-white hover:bg-primary-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                I added it
              </button>
              <button
                type="button"
                onClick={() => setShowIOSSheet(false)}
                className="inline-flex min-h-11 items-center justify-center rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
