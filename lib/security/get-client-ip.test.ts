// getClientIp tests (bug hunt R2, 2026-12-01).
// The trust model: Tailscale Serve/Funnel is the only ingress (app binds
// 127.0.0.1) and it overwrites/prepends X-Forwarded-For with the observed
// connection — via Funnel as "ip:port". First entry, port stripped, is the
// key. cf-connecting-ip must never be trusted (no Cloudflare in path;
// Funnel passes it through, proven live).

import { describe, it, expect } from "vitest";
import { getClientIp } from "./index";

const h = (init: Record<string, string>) => new Headers(init);

describe("getClientIp", () => {
  it("keys on the first XFF entry (the edge-observed address)", () => {
    expect(getClientIp(h({ "x-forwarded-for": "203.0.113.7" }))).toBe("203.0.113.7");
    expect(getClientIp(h({ "x-forwarded-for": "203.0.113.7, 198.51.100.9" }))).toBe(
      "203.0.113.7"
    );
  });

  it("strips the source port Funnel includes", () => {
    expect(getClientIp(h({ "x-forwarded-for": "203.0.113.7:54321" }))).toBe("203.0.113.7");
    expect(getClientIp(h({ "x-forwarded-for": "203.0.113.7:54321, 198.51.100.9" }))).toBe(
      "203.0.113.7"
    );
  });

  it("handles IPv6 with and without port", () => {
    expect(getClientIp(h({ "x-forwarded-for": "2001:db8::1" }))).toBe("2001:db8::1");
    expect(getClientIp(h({ "x-forwarded-for": "[2001:db8::1]:443" }))).toBe("2001:db8::1");
    expect(getClientIp(h({ "x-forwarded-for": "[2001:db8::1]" }))).toBe("2001:db8::1");
  });

  it("ignores cf-connecting-ip entirely (spoofable through Funnel)", () => {
    expect(
      getClientIp(
        h({ "cf-connecting-ip": "198.51.100.99", "x-forwarded-for": "203.0.113.7:1234" })
      )
    ).toBe("203.0.113.7");
    // With no XFF at all, a CF header alone must not become the key.
    expect(getClientIp(h({ "cf-connecting-ip": "198.51.100.99" }))).toBe("unknown");
  });

  it("falls back to x-real-ip, then unknown", () => {
    expect(getClientIp(h({ "x-real-ip": "203.0.113.8" }))).toBe("203.0.113.8");
    expect(getClientIp(h({}))).toBe("unknown");
    expect(getClientIp(h({ "x-forwarded-for": "  " }))).toBe("unknown");
  });

  it("same client with different source ports shares one key", () => {
    const a = getClientIp(h({ "x-forwarded-for": "203.0.113.7:1111" }));
    const b = getClientIp(h({ "x-forwarded-for": "203.0.113.7:2222" }));
    expect(a).toBe(b);
  });
});
