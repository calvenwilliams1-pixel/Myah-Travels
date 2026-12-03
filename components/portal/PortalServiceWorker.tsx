"use client";

import { useEffect, useRef } from "react";
import {
  readOfflineRemoved,
  writeOfflineRemoved,
} from "@/lib/portal/offline-optout";
import { isSaveFailureReason } from "@/lib/portal/save-status";

/**
 * Registers the portal offline service worker (scope /portal/) and
 * kicks the precache fill for this portal. Mirrors the /m worker
 * registration: persist storage, one-shot reload on controller
 * change after a deploy, update check when the tab becomes visible.
 *
 * When the worker reports the cache is ready, fire the
 * offline-ready beacon (Worker C's endpoint) and broadcast a window
 * event so the install card can flip to its "Saved offline" chip.
 *
 * The beacon names each cached itinerary + revision (bugfix slice
 * E): the server only syncs lastSeenVersion when both are present,
 * and the old revision-only body left "updated since they last
 * looked" stuck forever. Entries come from the worker's registry
 * report, with the wall's precache JSON and the itinerary page's
 * revision meta as fallbacks.
 */
export default function PortalServiceWorker({
  slug,
  portalId,
}: {
  slug: string;
  portalId: number;
}) {
  const revisionRef = useRef<number | null>(null);
  const itinerariesRef = useRef<{ id: number; revision: number | null }[]>([]);

  useEffect(() => {
    if (navigator.storage?.persist) {
      navigator.storage.persist().catch(() => {});
    }
    if (!("serviceWorker" in navigator)) return;

    let reloaded = false;
    const onControllerChange = () => {
      if (reloaded) return;
      reloaded = true;
      window.location.reload();
    };
    navigator.serviceWorker.addEventListener(
      "controllerchange",
      onControllerChange
    );

    const postToWorker = (message: Record<string, unknown>) => {
      const target =
        navigator.serviceWorker.controller ??
        registration?.active ??
        registration?.waiting ??
        registration?.installing;
      target?.postMessage(message);
    };

    const onMessage = (event: MessageEvent) => {
      const data = event.data as {
        type?: string;
        slug?: string;
        ready?: boolean;
        optedOut?: boolean;
        revision?: number | null;
        itineraries?: { id: number; revision: number | null }[];
        updatedAt?: string | null;
        reason?: unknown;
      } | null;
      if (!data || data.slug !== slug) return;

      if (data.type === "mct-itinerary-updated") {
        // Background refresh saved a newer itinerary (pwa R9):
        // keep the beacon refs current and tell the page so the
        // "Saved offline · updated …" chip refreshes live instead
        // of showing the pre-refresh freshness. A removed portal
        // surfaces nothing.
        if (readOfflineRemoved(slug)) return;
        if (typeof data.revision === "number") revisionRef.current = data.revision;
        if (Array.isArray(data.itineraries)) {
          itinerariesRef.current = data.itineraries;
        }
        window.dispatchEvent(
          new CustomEvent("mct-itinerary-updated", {
            detail: {
              slug,
              revision: data.revision ?? null,
              updatedAt: data.updatedAt ?? null,
            },
          })
        );
        return;
      }

      if (data.type === "mct-cache-failed") {
        // Save failed (pwa R8): broadcast so the install card can
        // leave "Saving your trip…" for the failure state. Never
        // beacon — offline-ready stamps only from mct-cache-ready
        // below. A removed portal shows no failure UI.
        if (readOfflineRemoved(slug)) return;
        window.dispatchEvent(
          new CustomEvent("mct-cache-failed", {
            detail: {
              slug,
              reason: isSaveFailureReason(data.reason)
                ? data.reason
                : "incomplete",
            },
          })
        );
        return;
      }

      if (data.type === "mct-status-reply") {
        if (typeof data.revision === "number") revisionRef.current = data.revision;
        if (Array.isArray(data.itineraries)) {
          itinerariesRef.current = data.itineraries;
        }
        // Removed from this device (pwa R11): the worker's
        // tombstone wins — mirror it page-side and never ask for
        // a refill. If only the page flag is set (Remove tapped
        // with no controlling worker), sync the choice to the
        // worker instead of refilling.
        if (data.optedOut) {
          writeOfflineRemoved(slug, true);
          return;
        }
        if (readOfflineRemoved(slug)) {
          postToWorker({ type: "mct-remove-portal", slug });
          return;
        }
        if (!data.ready && navigator.onLine) {
          postToWorker({ type: "mct-precache", slug });
        }
        return;
      }

      if (data.type === "mct-cache-ready") {
        // Removed from this device: no beacon, no ready broadcast.
        // The worker never sends this while opted out; this guards
        // a fill that finished as the member removed the portal.
        if (readOfflineRemoved(slug)) return;
        if (Array.isArray(data.itineraries)) {
          itinerariesRef.current = data.itineraries;
        }
        // One beacon per cached itinerary (bugfix slice E): the
        // server syncs lastSeenVersion only when itineraryId and
        // revision arrive together. Worker-reported entries win;
        // the wall's precache JSON and this page's itinerary meta
        // fill any gaps. No known itinerary -> bare stamp, which
        // still records offline_ready_at. Every beacon names this
        // portal (pwa R4): the server stamps only a session for
        // that portal, so a two-trip device can't mark the wrong
        // trip ready. This component is mounted per-portal with
        // that portal's id, and messages for other slugs are
        // ignored above, so the id is the portal actually cached.
        const byId = new Map<number, number | null>();
        const addEntry = (id: unknown, revision: unknown) => {
          if (typeof id !== "number" || !Number.isInteger(id) || id <= 0) return;
          const rev =
            typeof revision === "number" &&
            Number.isInteger(revision) &&
            revision >= 0
              ? revision
              : null;
          if (!byId.has(id) || (byId.get(id) == null && rev != null)) {
            byId.set(id, rev);
          }
        };
        for (const it of itinerariesRef.current) addEntry(it.id, it.revision);
        try {
          const el = document.getElementById("mct-portal-precache");
          if (el?.textContent) {
            const precache = JSON.parse(el.textContent) as {
              itineraries?: { id?: unknown; revision?: unknown }[];
            };
            for (const it of precache.itineraries ?? []) {
              addEntry(it.id, it.revision);
            }
          }
        } catch {
          // Malformed precache JSON: the worker report still counts.
        }
        const itinMatch = /\/itinerary\/(\d+)\/?$/.exec(window.location.pathname);
        if (itinMatch) {
          const meta = document
            .querySelector('meta[name="mct-portal-revision"]')
            ?.getAttribute("content");
          addEntry(
            Number(itinMatch[1]),
            meta != null && meta !== "" ? Number(meta) : revisionRef.current
          );
        }
        const beacon = (body: Record<string, unknown>) => {
          fetch("/api/portal/offline-ready", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
            keepalive: true,
          }).catch(() => {});
        };
        const syncEntries = [...byId.entries()].filter(([, rev]) => rev != null);
        if (syncEntries.length > 0) {
          for (const [itineraryId, revision] of syncEntries) {
            beacon({ portalId, itineraryId, revision });
          }
        } else {
          beacon({ portalId });
        }
        window.dispatchEvent(
          new CustomEvent("mct-cache-ready", {
            detail: { slug, updatedAt: data.updatedAt ?? null },
          })
        );
      }
    };
    navigator.serviceWorker.addEventListener("message", onMessage);

    let registration: ServiceWorkerRegistration | undefined;
    navigator.serviceWorker
      .register("/portal/sw.js", { scope: "/portal/" })
      .then((reg) => {
        registration = reg;
        const askStatus = () => postToWorker({ type: "mct-status", slug });
        if (reg.active) {
          askStatus();
        } else {
          const worker = reg.installing ?? reg.waiting;
          worker?.addEventListener("statechange", () => {
            if (worker.state === "activated") askStatus();
          });
        }
      })
      .catch(() => {});

    const onVisible = () => {
      if (document.visibilityState === "visible") {
        registration?.update().catch(() => {});
      }
    };
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      navigator.serviceWorker.removeEventListener(
        "controllerchange",
        onControllerChange
      );
      navigator.serviceWorker.removeEventListener("message", onMessage);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [slug, portalId]);

  return null;
}
