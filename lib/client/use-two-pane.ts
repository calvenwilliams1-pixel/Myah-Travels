"use client";

import { useEffect, useState } from "react";

/*
 * UI round 2 Drop 3 (2026-12-01) — two-pane tablet mode, behind
 * this code-constant flag. ONLY Photos + People, ONLY ≥900px
 * landscape (Claude over Gemini's ≥768). Portrait 768 stays
 * single column; phone behaviour is untouched.
 */

export const TWO_PANE_ENABLED = true;

const QUERY = "(min-width: 900px) and (orientation: landscape)";

export function useTwoPane(): boolean {
  const [matches, setMatches] = useState(false);

  useEffect(() => {
    if (!TWO_PANE_ENABLED) return;
    const mql = window.matchMedia(QUERY);
    const update = () => setMatches(mql.matches);
    update();
    mql.addEventListener("change", update);
    return () => mql.removeEventListener("change", update);
  }, []);

  return TWO_PANE_ENABLED && matches;
}
