import { describe, it, expect, vi } from "vitest";
import { render } from "@testing-library/react";
import React from "react";

// Risky fix #59 (pass4-uploads R9): the rendered contact form must
// carry the honeypot + render-timestamp fields the server checks,
// and the honeypot must be invisible and unreachable for people:
// off-screen, not focusable (tabIndex -1), aria-hidden, no label,
// autocomplete off.

vi.mock("@/app/(public)/contact/actions", () => ({
  submitInquiryAction: vi.fn(async () => ({ success: true })),
}));

import ContactPage from "@/app/(public)/contact/page";

describe("ContactPage spam traps (Risky #59)", () => {
  it("renders the honeypot field, hidden from people", () => {
    const { container } = render(<ContactPage />);
    const honeypot = container.querySelector('input[name="website"]');
    expect(honeypot).toBeTruthy();
    expect(honeypot?.getAttribute("tabindex")).toBe("-1");
    expect(honeypot?.getAttribute("autocomplete")).toBe("off");
    // Wrapped in an aria-hidden container so assistive tech skips it.
    expect(honeypot?.closest('[aria-hidden="true"]')).toBeTruthy();
    // No label may point at it (a labelled field is a field for humans).
    const id = honeypot?.getAttribute("id");
    if (id) {
      expect(container.querySelector(`label[for="${id}"]`)).toBeNull();
    }
    expect(honeypot?.closest("label")).toBeNull();
    // Off-screen positioning on the wrapper.
    const wrapper = honeypot?.closest('[aria-hidden="true"]') as HTMLElement | null;
    expect(wrapper?.style.position).toBe("absolute");
    expect(wrapper?.style.left).toBe("-9999px");
  });

  it("renders the hidden render-timestamp field", () => {
    const { container } = render(<ContactPage />);
    const started = container.querySelector('input[name="formStartedAt"]');
    expect(started).toBeTruthy();
    expect(started?.getAttribute("type")).toBe("hidden");
  });

  it("keeps the real fields intact", () => {
    const { container } = render(<ContactPage />);
    expect(container.querySelector('input[name="fullName"]')).toBeTruthy();
    expect(container.querySelector('input[name="email"]')).toBeTruthy();
    expect(container.querySelector('input[name="phone"]')).toBeTruthy();
    expect(container.querySelector('button[type="submit"]')).toBeTruthy();
  });
});
