import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import React from "react";
import PortalInstallCard from "./PortalInstallCard";
import { SAVE_TIMEOUT_MS } from "@/lib/portal/save-status";

// Installed-app save states (bug-hunt pwa R8): "Saving your trip…"
// must always resolve — worker-reported failure, page-side
// timeout, ready, or removed — with a working retry. The worker
// is mocked at the navigator.serviceWorker boundary; messages are
// delivered exactly as the real worker sends them.

const SLUG = "r8-trip";
let swMessageListener: ((event: { data: unknown }) => void) | null = null;
let postMessage: ReturnType<typeof vi.fn>;

function swSend(data: Record<string, unknown>) {
  act(() => {
    swMessageListener?.({ data: { slug: SLUG, ...data } });
  });
}

function renderCard() {
  return render(
    <PortalInstallCard
      label="Save this trip to your phone"
      slug={SLUG}
      portalId={42}
      departureDate={null}
    />
  );
}

beforeEach(() => {
  localStorage.clear();
  swMessageListener = null;
  postMessage = vi.fn();
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: (query: string) => ({
      matches: query.includes("display-mode: standalone"),
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }),
  });
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: {
      controller: { postMessage },
      addEventListener: (type: string, cb: (event: { data: unknown }) => void) => {
        if (type === "message") swMessageListener = cb;
      },
      removeEventListener: () => {},
      ready: Promise.resolve({ active: { postMessage } }),
    },
  });
  Object.defineProperty(window, "caches", {
    configurable: true,
    value: { match: vi.fn(async () => undefined) },
  });
  vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 204 })));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("PortalInstallCard save states (pwa R8)", () => {
  it("shows Saving your trip… while the fill is in flight", () => {
    renderCard();
    expect(screen.getByText("Saving your trip…")).toBeTruthy();
    // Mount asks the worker for status.
    expect(postMessage).toHaveBeenCalledWith({ type: "mct-status", slug: SLUG });
  });

  it("worker-reported failure replaces the spinner with copy + Try again", () => {
    renderCard();
    swSend({ type: "mct-cache-failed", reason: "network" });
    expect(screen.queryByText("Saving your trip…")).toBeNull();
    expect(
      screen.getByText(
        "We couldn't save your trip for offline use. Check your connection, then try again."
      )
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("no-precache failure uses the sign-in copy", () => {
    renderCard();
    swSend({ type: "mct-cache-failed", reason: "no-precache" });
    expect(
      screen.getByText(
        "We couldn't save your trip for offline use. Open your trip link again, then try again."
      )
    ).toBeTruthy();
  });

  it("a recorded failure rides the status reply (survives reload)", () => {
    renderCard();
    swSend({
      type: "mct-status-reply",
      ready: false,
      optedOut: false,
      updatedAt: null,
      saveFailed: { reason: "http", at: "2026-12-02T12:00:00Z" },
    });
    expect(screen.queryByText("Saving your trip…")).toBeNull();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("Try again re-runs the save and returns to saving", () => {
    renderCard();
    swSend({ type: "mct-cache-failed", reason: "network" });
    postMessage.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(postMessage).toHaveBeenCalledWith({ type: "mct-precache", slug: SLUG });
    expect(screen.getByText("Saving your trip…")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("success after retry clears the failure and shows Saved offline", () => {
    renderCard();
    swSend({ type: "mct-cache-failed", reason: "network" });
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    act(() => {
      window.dispatchEvent(
        new CustomEvent("mct-cache-ready", {
          detail: { slug: SLUG, updatedAt: new Date().toISOString() },
        })
      );
    });
    expect(screen.getByText(/Saved offline/)).toBeTruthy();
    expect(screen.queryByText(/couldn't save your trip/i)).toBeNull();
  });

  it("timeout exits the saving state when the worker never answers", () => {
    vi.useFakeTimers();
    renderCard();
    expect(screen.getByText("Saving your trip…")).toBeTruthy();
    act(() => {
      vi.advanceTimersByTime(SAVE_TIMEOUT_MS);
    });
    expect(screen.queryByText("Saving your trip…")).toBeNull();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("a late ready after the timeout still wins", () => {
    vi.useFakeTimers();
    renderCard();
    act(() => {
      vi.advanceTimersByTime(SAVE_TIMEOUT_MS);
    });
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    swSend({
      type: "mct-status-reply",
      ready: true,
      optedOut: false,
      updatedAt: new Date().toISOString(),
      saveFailed: null,
    });
    expect(screen.getByText(/Saved offline/)).toBeTruthy();
  });

  it("removed-from-device suppresses the failure state (pwa R11)", () => {
    renderCard();
    swSend({
      type: "mct-status-reply",
      ready: false,
      optedOut: true,
      updatedAt: null,
      saveFailed: null,
    });
    expect(screen.getByText("Removed from this device")).toBeTruthy();
    // A stray failure report must not replace the removed state.
    swSend({ type: "mct-cache-failed", reason: "network" });
    expect(screen.getByText("Removed from this device")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("a failed re-fill never un-readies a saved trip", () => {
    renderCard();
    swSend({
      type: "mct-status-reply",
      ready: true,
      optedOut: false,
      updatedAt: new Date().toISOString(),
      saveFailed: null,
    });
    expect(screen.getByText(/Saved offline/)).toBeTruthy();
    swSend({ type: "mct-cache-failed", reason: "network" });
    expect(screen.getByText(/Saved offline/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("itinerary-updated refreshes the chip freshness live (pwa R9)", () => {
    renderCard();
    const twoHoursAgo = new Date(Date.now() - 2 * 3600000).toISOString();
    swSend({
      type: "mct-status-reply",
      ready: true,
      optedOut: false,
      updatedAt: twoHoursAgo,
      saveFailed: null,
    });
    expect(screen.getByText(/updated 2h ago/)).toBeTruthy();
    act(() => {
      window.dispatchEvent(
        new CustomEvent("mct-itinerary-updated", {
          detail: { slug: SLUG, updatedAt: new Date().toISOString() },
        })
      );
    });
    expect(screen.getByText(/updated just now/)).toBeTruthy();
    // Other portals' updates don't touch this chip.
    act(() => {
      window.dispatchEvent(
        new CustomEvent("mct-itinerary-updated", {
          detail: { slug: "other-trip", updatedAt: twoHoursAgo },
        })
      );
    });
    expect(screen.getByText(/updated just now/)).toBeTruthy();
  });

  it("messages for other portals are ignored", () => {
    renderCard();
    act(() => {
      swMessageListener?.({
        data: { type: "mct-cache-failed", slug: "other-trip", reason: "network" },
      });
    });
    expect(screen.getByText("Saving your trip…")).toBeTruthy();
  });
});
