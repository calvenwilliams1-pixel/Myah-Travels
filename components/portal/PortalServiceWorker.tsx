"use client";

import { useEffect, useRef } from "react";

/**
 * Registers the portal offline service worker (scope /portal/) and
 * kicks the precache fill for this portal. Mirrors the /m worker
 * registration: persist storage, one-shot reload on controller
 * change after a deploy, update check when the tab becomes visible.
 *
 * When the worker reports the cache is ready, fire the
 * offline-ready beacon (Worker C's endpoint) and broadcast a window
 * event so the install card can flip to its "Saved offline" chip.
 */
export default function PortalServiceWorker({
  slug,
  portalId,
}: {
  slug: string;
  portalId: number;
}) {
  const revisionRef = useRef<number | null>(null);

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
        revision?: number | null;
        updatedAt?: string | null;
      } | null;
      if (!data || data.slug !== slug) return;

      if (data.type === "mct-status-reply") {
        if (typeof data.revision === "number") revisionRef.current = data.revision;
        if (!data.ready && navigator.onLine) {
          postToWorker({ type: "mct-precache", slug });
        }
        return;
      }

      if (data.type === "mct-cache-ready") {
        fetch("/api/portal/offline-ready", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            revisionRef.current != null ? { revision: revisionRef.current } : {}
          ),
          keepalive: true,
        }).catch(() => {});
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
