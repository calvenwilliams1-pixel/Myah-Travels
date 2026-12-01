import { useEffect, useState } from "react";

/*
 * UI round 2 (2026-12-01) — skeletons appear only after 250ms of
 * loading (panel call: self-hosted loads are fast; instant
 * skeletons flicker worse than a plain wait). Returns true once
 * `active` has been true continuously for `delayMs`.
 */

export function useDelayedLoading(active: boolean, delayMs = 250): boolean {
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (!active) {
      setShow(false);
      return;
    }
    const t = setTimeout(() => setShow(true), delayMs);
    return () => clearTimeout(t);
  }, [active, delayMs]);
  return show;
}
