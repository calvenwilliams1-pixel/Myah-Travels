"use client";

import { useEffect } from "react";

/**
 * Registers the /m service worker and guards against deploy skew:
 * when a new worker takes control after a deploy, reload once so
 * the open app never runs yesterday's JavaScript against today's
 * server. Also asks the browser to keep the app's storage
 * (persist) so Android does not evict it under storage pressure.
 */
export default function ServiceWorker() {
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

    let registration: ServiceWorkerRegistration | undefined;
    navigator.serviceWorker
      .register("/sw.js", { scope: "/m" })
      .then((reg) => {
        registration = reg;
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
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);
  return null;
}
