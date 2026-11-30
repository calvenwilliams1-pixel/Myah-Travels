"use client";

import { useEffect, useState } from "react";

/**
 * Resume ping + connection banner. On becoming visible, asks the
 * health endpoint whether MyCalTravels is reachable, so "no
 * internet" and "can't reach the site" read differently. Drafts are
 * kept either way.
 */
export default function HealthPing() {
  const [state, setState] = useState<"ok" | "offline" | "unreachable">("ok");

  useEffect(() => {
    let cancelled = false;
    async function ping() {
      if (!navigator.onLine) {
        if (!cancelled) setState("offline");
        return;
      }
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 6000);
        const res = await fetch("/api/m/health", {
          headers: { Accept: "application/json" },
          signal: controller.signal,
        });
        clearTimeout(timer);
        if (!cancelled) setState(res.ok ? "ok" : "unreachable");
      } catch {
        if (!cancelled) setState(navigator.onLine ? "unreachable" : "offline");
      }
    }
    const onVisible = () => {
      if (document.visibilityState === "visible") ping();
    };
    const onOnline = () => ping();
    const onOffline = () => setState("offline");
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    ping();
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  if (state === "ok") return null;
  return (
    <div className="bg-amber-100 border-b border-warning/30 text-amber-900 text-sm text-center px-4 py-2">
      {state === "offline"
        ? "You're offline. Anything you type is kept on this phone."
        : "Can't reach MyCalTravels right now. Anything you type is kept on this phone."}
    </div>
  );
}
