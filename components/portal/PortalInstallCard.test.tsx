import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import React from "react";
import PortalInstallCard, { classifyIOSInstall, relativeTime } from "./PortalInstallCard";
import { renderToString } from "react-dom/server";
import { hydrateRoot } from "react-dom/client";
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

// iOS install guidance (bug-hunt pwa R10): only Safari proper can
// Add to Home Screen. Third-party iOS browsers and in-app webviews
// must get open-in-Safari guidance, never the Share steps and never
// silence. UA strings are real shapes (Safari freezes its OS token;
// CriOS/FxiOS/EdgiOS/OPiOS/DuckDuckGo are the iOS browser tokens;
// WKWebViews drop Safari/ or Version/).
const UA_IOS_SAFARI =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.7.5 Mobile/15E148 Safari/604.1";
const UA_IOS_CHROME =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/153.0.8010.24 Mobile/15E148 Safari/604.1";
const UA_IOS_FIREFOX =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/161.1 Mobile/15E148 Safari/604.1";
const UA_IOS_EDGE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) EdgiOS/158.4370.45 Mobile/15E148 Safari/604.1";
const UA_IOS_OPERA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) OPiOS/14.0.0.104835 Mobile/15E148 Safari/604.1";
const UA_IOS_DUCKDUCKGO =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) DuckDuckGo/7.99.0 Mobile/15E148 Safari/604.1";
const UA_IOS_FACEBOOK =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/23G83 Safari/604.1 [FBAN/FBIOS;FBAV/577.1.0.69.74]";
const UA_IOS_WEBVIEW_NO_SAFARI =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148";
const UA_IOS_WEBVIEW_NO_VERSION =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Safari/604.1";
const UA_IPAD_SAFARI_DESKTOP =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15";
const UA_IPAD_CHROME_DESKTOP =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/158 Version/11.1.1 Safari/605.1.15";
const UA_ANDROID_CHROME =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36";
const UA_DESKTOP_CHROME =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

describe("classifyIOSInstall (pwa R10)", () => {
  it("iOS Safari proper can install", () => {
    expect(classifyIOSInstall(UA_IOS_SAFARI)).toBe("safari");
  });

  it("third-party iOS browsers need Safari", () => {
    expect(classifyIOSInstall(UA_IOS_CHROME)).toBe("needs-safari");
    expect(classifyIOSInstall(UA_IOS_FIREFOX)).toBe("needs-safari");
    expect(classifyIOSInstall(UA_IOS_EDGE)).toBe("needs-safari");
    expect(classifyIOSInstall(UA_IOS_OPERA)).toBe("needs-safari");
    expect(classifyIOSInstall(UA_IOS_DUCKDUCKGO)).toBe("needs-safari");
  });

  it("in-app webviews need Safari, with or without a Safari token", () => {
    expect(classifyIOSInstall(UA_IOS_FACEBOOK)).toBe("needs-safari");
    expect(classifyIOSInstall(UA_IOS_WEBVIEW_NO_SAFARI)).toBe("needs-safari");
    expect(classifyIOSInstall(UA_IOS_WEBVIEW_NO_VERSION)).toBe("needs-safari");
  });

  it("iPad desktop-site UA is iOS only with touch points", () => {
    expect(
      classifyIOSInstall(UA_IPAD_SAFARI_DESKTOP, {
        platform: "MacIntel",
        maxTouchPoints: 5,
      })
    ).toBe("safari");
    expect(
      classifyIOSInstall(UA_IPAD_CHROME_DESKTOP, {
        platform: "MacIntel",
        maxTouchPoints: 5,
      })
    ).toBe("needs-safari");
    // A real Mac reports 0 touch points: not iOS, no guidance.
    expect(
      classifyIOSInstall(UA_IPAD_SAFARI_DESKTOP, {
        platform: "MacIntel",
        maxTouchPoints: 0,
      })
    ).toBe("none");
  });

  it("Android and desktop are not iOS", () => {
    expect(classifyIOSInstall(UA_ANDROID_CHROME)).toBe("none");
    expect(classifyIOSInstall(UA_DESKTOP_CHROME)).toBe("none");
    expect(classifyIOSInstall("")).toBe("none");
  });
});

describe("PortalInstallCard iOS guidance (pwa R10)", () => {
  function setBrowser(ua: string, opts: { platform?: string; maxTouchPoints?: number } = {}) {
    // In-browser (not installed): standalone media query does not match.
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: (query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      }),
    });
    Object.defineProperty(navigator, "userAgent", { configurable: true, value: ua });
    Object.defineProperty(navigator, "platform", {
      configurable: true,
      value: opts.platform ?? "iPhone",
    });
    Object.defineProperty(navigator, "maxTouchPoints", {
      configurable: true,
      value: opts.maxTouchPoints ?? 5,
    });
  }

  it("iOS Chrome gets open-in-Safari guidance, not silence or Share steps", () => {
    setBrowser(UA_IOS_CHROME);
    renderCard();
    expect(screen.getByText(/open this page in Safari/i)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Copy link" })).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Save this trip to your phone" })
    ).toBeNull();
    expect(screen.queryByText(/Add this trip to your home screen/i)).toBeNull();
  });

  it("iOS Firefox and Edge get the same guidance", () => {
    setBrowser(UA_IOS_FIREFOX);
    const first = renderCard();
    expect(screen.getByText(/open this page in Safari/i)).toBeTruthy();
    first.unmount();
    setBrowser(UA_IOS_EDGE);
    renderCard();
    expect(screen.getByText(/open this page in Safari/i)).toBeTruthy();
  });

  it("generic iOS webview (no Safari token) gets the guidance", () => {
    setBrowser(UA_IOS_WEBVIEW_NO_SAFARI);
    renderCard();
    expect(screen.getByText(/open this page in Safari/i)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Copy link" })).toBeTruthy();
  });

  it("Copy link copies the page URL and confirms", async () => {
    setBrowser(UA_IOS_CHROME);
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    renderCard();
    fireEvent.click(screen.getByRole("button", { name: "Copy link" }));
    expect(await screen.findByText("Link copied")).toBeTruthy();
    expect(writeText).toHaveBeenCalledWith(window.location.href);
  });

  it("iOS Safari keeps the label button and the Share sheet steps", () => {
    setBrowser(UA_IOS_SAFARI);
    renderCard();
    fireEvent.click(
      screen.getByRole("button", { name: "Save this trip to your phone" })
    );
    expect(screen.getByText("Add this trip to your home screen")).toBeTruthy();
    expect(screen.getByText(/Tap the Share button/)).toBeTruthy();
    expect(screen.getByText(/Add to Home Screen/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "I added it" })).toBeTruthy();
    expect(screen.queryByText(/open this page in Safari/i)).toBeNull();
  });

  it("Android without a deferred prompt shows no card", () => {
    setBrowser(UA_ANDROID_CHROME, { platform: "Linux armv8l", maxTouchPoints: 5 });
    renderCard();
    expect(screen.queryByText(/open this page in Safari/i)).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Save this trip to your phone" })
    ).toBeNull();
  });

  it("dismissal is respected on iOS non-Safari (no nagging)", () => {
    setBrowser(UA_IOS_CHROME);
    localStorage.setItem(`mct-install-dismissed-${SLUG}`, "1");
    renderCard();
    expect(screen.queryByText(/open this page in Safari/i)).toBeNull();
    expect(screen.queryByRole("button", { name: "Copy link" })).toBeNull();
  });

  it("already-installed flag is respected on iOS Safari", () => {
    setBrowser(UA_IOS_SAFARI);
    localStorage.setItem(`mct-installed-${SLUG}`, "1");
    renderCard();
    expect(
      screen.queryByRole("button", { name: "Save this trip to your phone" })
    ).toBeNull();
  });

  it("standalone (installed) shows the chip, never install guidance", () => {
    // Top-level beforeEach already stubs standalone matchMedia.
    Object.defineProperty(navigator, "userAgent", {
      configurable: true,
      value: UA_IOS_CHROME,
    });
    renderCard();
    expect(screen.getByText("Saving your trip…")).toBeTruthy();
    expect(screen.queryByText(/open this page in Safari/i)).toBeNull();
  });
});

// Hydration determinism (bug-hunt pass3 R1): first paint must not
// depend on anything the server cannot know — navigator (iOS kind)
// or the device clock (nudge window, relative dates). The card used
// to read navigator.userAgent during render, so an iPhone's first
// client render disagreed structurally with SSR; and its dates
// formatted in the ambient locale against the server's en-CA.
describe("PortalInstallCard hydration determinism (pass3 R1)", () => {
  function setBrowser(ua: string) {
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: (query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      }),
    });
    Object.defineProperty(navigator, "userAgent", { configurable: true, value: ua });
    Object.defineProperty(navigator, "platform", { configurable: true, value: "iPhone" });
    Object.defineProperty(navigator, "maxTouchPoints", { configurable: true, value: 5 });
  }

  it("first paint (SSR) does not read navigator: no iOS markup even with an iOS UA", () => {
    setBrowser(UA_IOS_SAFARI);
    const html = renderToString(
      <PortalInstallCard
        label="Save this trip to your phone"
        slug={SLUG}
        portalId={42}
        departureDate={null}
      />
    );
    // Server output for every visitor: nudge only (here: nothing).
    // Pre-fix, this string carried the iOS card + label button.
    expect(html).not.toContain("Save this trip to your phone");
    expect(html).not.toContain("open this page in Safari");
  });

  it("hydrates cleanly with an iOS UA, then shows the guidance after mount", () => {
    setBrowser(UA_IOS_CHROME);
    const el = (
      <PortalInstallCard
        label="Save this trip to your phone"
        slug={SLUG}
        portalId={42}
        departureDate={null}
      />
    );
    const html = renderToString(el);
    const container = document.createElement("div");
    container.innerHTML = html;
    document.body.appendChild(container);
    const errors: string[] = [];
    const spy = vi.spyOn(console, "error").mockImplementation((...args: any[]) => {
      errors.push(args.map(String).join(" "));
    });
    try {
      act(() => {
        hydrateRoot(container, el);
      });
    } finally {
      spy.mockRestore();
    }
    const hydrationErrors = errors.filter((e) =>
      /hydrat|did not match|server rendered/i.test(e)
    );
    expect(hydrationErrors).toEqual([]);
    // Mount effect resolved the iOS kind: guidance is on screen.
    expect(container.textContent).toContain("open this page in Safari");
  });

  it("nudge window is judged on the server instant at first paint, device clock after mount", () => {
    vi.useFakeTimers();
    // Device clock is long past the trip; the server rendered 5 days
    // before departure, so SSR (and first client paint) show the nudge.
    vi.setSystemTime(new Date("2027-01-01T00:00:00Z"));
    const el = (
      <PortalInstallCard
        label="Save this trip to your phone"
        slug={SLUG}
        portalId={42}
        departureDate="2026-12-10"
        serverNow="2026-12-05T12:00:00Z"
      />
    );
    const html = renderToString(el);
    expect(html).toContain("Heading out soon");
    const container = document.createElement("div");
    container.innerHTML = html;
    document.body.appendChild(container);
    const errors: string[] = [];
    const spy = vi.spyOn(console, "error").mockImplementation((...args: any[]) => {
      errors.push(args.map(String).join(" "));
    });
    try {
      act(() => {
        hydrateRoot(container, el);
      });
    } finally {
      spy.mockRestore();
    }
    expect(
      errors.filter((e) => /hydrat|did not match|server rendered/i.test(e))
    ).toEqual([]);
    // After mount the device clock rules: trip is over, nudge gone.
    expect(container.textContent).not.toContain("Heading out soon");
  });

  it("relativeTime date fallback is pinned to en-CA", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-02T12:00:00Z"));
    // en-CA "Nov 20"; an ambient-locale formatter gives en-GB "20 Nov".
    expect(relativeTime("2026-11-20T12:00:00Z")).toBe("Nov 20");
  });
});
