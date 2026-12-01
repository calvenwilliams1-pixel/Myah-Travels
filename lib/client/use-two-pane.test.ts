// Two-pane tablet hook (UI round 2 Drop 3, 2026-12-01): true only
// at ≥900px landscape, behind the code-constant flag.

import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useTwoPane } from "./use-two-pane";

type Listener = () => void;

function mockMatchMedia(initial: boolean) {
  let matches = initial;
  const listeners = new Set<Listener>();
  const mql = {
    get matches() {
      return matches;
    },
    media: "(min-width: 900px) and (orientation: landscape)",
    addEventListener: (_: string, fn: Listener) => listeners.add(fn),
    removeEventListener: (_: string, fn: Listener) => listeners.delete(fn),
  };
  vi.stubGlobal("matchMedia", vi.fn(() => mql));
  return {
    set(next: boolean) {
      matches = next;
      listeners.forEach((fn) => fn());
    },
  };
}

describe("useTwoPane", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("is false below the breakpoint", () => {
    mockMatchMedia(false);
    const { result } = renderHook(() => useTwoPane());
    expect(result.current).toBe(false);
  });

  it("is true at ≥900px landscape and follows changes", () => {
    const mm = mockMatchMedia(true);
    const { result } = renderHook(() => useTwoPane());
    expect(result.current).toBe(true);
    act(() => mm.set(false));
    expect(result.current).toBe(false);
    act(() => mm.set(true));
    expect(result.current).toBe(true);
  });
});
