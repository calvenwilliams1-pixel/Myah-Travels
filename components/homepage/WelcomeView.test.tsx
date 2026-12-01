// WelcomeView render checks (welcome editor, 2026-11-30): the
// pure component behind both the public homepage and the phone
// editor's preview frame renders the same words either way, and
// unsafe stored links fall back to /contact at render time.

import { describe, it, expect } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import WelcomeView from "./WelcomeView";
import { EMPTY_WELCOME, type WelcomeContent } from "@/lib/welcome";

const content: WelcomeContent = {
  photo: "/images/welcome-banner.jpg",
  photoFocal: "center",
  heading: "Welcome to MyCalTravels",
  text: "Trips planned with care.",
  buttonLabel: "Plan a trip with me",
  buttonHref: "/contact",
};

describe("WelcomeView", () => {
  it("renders heading, words and button in every layout (preview mode)", () => {
    for (const template of ["banner", "overlay", "split"] as const) {
      const html = renderToStaticMarkup(
        <WelcomeView template={template} content={content} preview />
      );
      expect(html).toContain("Welcome to MyCalTravels");
      expect(html).toContain("Trips planned with care.");
      expect(html).toContain("Plan a trip with me");
      expect(html).toContain("/images/welcome-banner.jpg");
      // Preview mode never navigates: no anchor for the button.
      expect(html).not.toContain('href="/contact"');
    }
  });

  it("public mode links the button and sanitizes unsafe hrefs", () => {
    const ok = renderToStaticMarkup(
      <WelcomeView template="banner" content={content} />
    );
    expect(ok).toContain('href="/contact"');

    const bad = renderToStaticMarkup(
      <WelcomeView
        template="banner"
        content={{ ...content, buttonHref: "javascript:alert(1)" }}
      />
    );
    expect(bad).not.toContain("javascript:");
    expect(bad).toContain('href="/contact"');
  });

  it("external links carry rel=noopener noreferrer", () => {
    const html = renderToStaticMarkup(
      <WelcomeView
        template="split"
        content={{ ...content, buttonHref: "https://example.com/trips" }}
      />
    );
    expect(html).toContain('href="https://example.com/trips"');
    expect(html).toContain('rel="noopener noreferrer"');
  });

  it("renders the brand fallback with no photo and hides an empty button", () => {
    const html = renderToStaticMarkup(
      <WelcomeView template="overlay" content={EMPTY_WELCOME} preview />
    );
    expect(html).toContain("hero-fallback");
    expect(html).not.toContain("btn-primary");
  });
});
