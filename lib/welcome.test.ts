import { describe, it, expect } from "vitest";
import {
  resolveWelcomeContent,
  parseWelcomeTemplateId,
  EMPTY_WELCOME,
  normalizeWelcomeContent,
  sanitizeButtonHref,
  validateButtonHref,
  validateWelcomeContent,
  welcomePhotoLargeSrc,
} from "./welcome";

describe("resolveWelcomeContent", () => {
  it("returns the saved fields", () => {
    const stored = JSON.stringify({
      photo: "/images/welcome-banner.jpg",
      photoFocal: "center",
      heading: "Welcome to MyCalTravels",
      text: "Trips planned with care.",
      buttonLabel: "Plan a trip with me",
      buttonHref: "/contact",
    });
    expect(resolveWelcomeContent(stored)).toEqual({
      photo: "/images/welcome-banner.jpg",
      photoFocal: "center",
      heading: "Welcome to MyCalTravels",
      text: "Trips planned with care.",
      buttonLabel: "Plan a trip with me",
      buttonHref: "/contact",
    });
  });

  it("fills missing fields with blanks", () => {
    const content = resolveWelcomeContent(JSON.stringify({ heading: "Hi" }));
    expect(content.heading).toBe("Hi");
    expect(content.photo).toBe("");
    expect(content.buttonHref).toBe("");
  });

  it("returns blanks for nothing saved or garbage", () => {
    expect(resolveWelcomeContent(null)).toEqual(EMPTY_WELCOME);
    expect(resolveWelcomeContent("not json")).toEqual(EMPTY_WELCOME);
  });
});

describe("parseWelcomeTemplateId", () => {
  it("accepts the three layouts and defaults to banner", () => {
    expect(parseWelcomeTemplateId("overlay")).toBe("overlay");
    expect(parseWelcomeTemplateId("split")).toBe("split");
    expect(parseWelcomeTemplateId("banner")).toBe("banner");
    expect(parseWelcomeTemplateId("canvas")).toBe("banner");
    expect(parseWelcomeTemplateId(null)).toBe("banner");
  });
});


describe("validateButtonHref", () => {
  it("accepts internal pages and full web addresses", () => {
    expect(validateButtonHref("/contact").ok).toBe(true);
    expect(validateButtonHref("/blog/my-post").ok).toBe(true);
    expect(validateButtonHref("https://example.com/page").ok).toBe(true);
    expect(validateButtonHref("http://example.com").ok).toBe(true);
    expect(validateButtonHref("").ok).toBe(true);
  });

  it("rejects script schemes, protocol-relative and credentialed links", () => {
    expect(validateButtonHref("javascript:alert(1)").ok).toBe(false);
    expect(validateButtonHref("data:text/html,<b>x</b>").ok).toBe(false);
    expect(validateButtonHref("vbscript:msgbox").ok).toBe(false);
    expect(validateButtonHref("//evil.example.com").ok).toBe(false);
    expect(validateButtonHref("/\\evil.example.com").ok).toBe(false);
    expect(validateButtonHref("https://user:pass@example.com").ok).toBe(false);
    expect(validateButtonHref("example.com").ok).toBe(false);
    expect(validateButtonHref("mailto:hi@example.com").ok).toBe(false);
    expect(validateButtonHref("/contact\u0007").ok).toBe(false);
    expect(validateButtonHref(`https://example.com/${"a".repeat(300)}`).ok).toBe(false);
  });
});

describe("sanitizeButtonHref", () => {
  it("passes safe links and nulls the rest", () => {
    expect(sanitizeButtonHref("/contact")).toBe("/contact");
    expect(sanitizeButtonHref(" https://example.com ")).toBe("https://example.com");
    expect(sanitizeButtonHref("javascript:alert(1)")).toBeNull();
    expect(sanitizeButtonHref("")).toBeNull();
  });
});

describe("normalizeWelcomeContent + validateWelcomeContent", () => {
  it("trims and normalizes line endings", () => {
    const out = normalizeWelcomeContent({
      photo: " /images/x.jpg ",
      photoFocal: "center",
      heading: " Hi ",
      text: "a\r\nb",
      buttonLabel: " Go ",
      buttonHref: " /contact ",
    });
    expect(out).toEqual({
      photo: "/images/x.jpg",
      photoFocal: "center",
      heading: "Hi",
      text: "a\nb",
      buttonLabel: "Go",
      buttonHref: "/contact",
    });
  });

  it("counts code points for caps (emoji counts once)", () => {
    const ok = { ...EMPTY_WELCOME, heading: "\u{1F600}".repeat(200) };
    expect(validateWelcomeContent(ok).heading).toBeUndefined();
    const over = { ...EMPTY_WELCOME, heading: "\u{1F600}".repeat(201) };
    expect(validateWelcomeContent(over).heading).toBeTruthy();
  });

  it("flags a bad button link", () => {
    const bad = { ...EMPTY_WELCOME, buttonHref: "javascript:alert(1)" };
    expect(validateWelcomeContent(bad).buttonHref).toBeTruthy();
  });
});

describe("welcomePhotoLargeSrc", () => {
  it("maps itinerary photos to the 2400 variant only", () => {
    expect(
      welcomePhotoLargeSrc("/api/uploads/itinerary-photos/abcdefghijklmnop.webp")
    ).toBe("/api/uploads/itinerary-photos/abcdefghijklmnop-2400.webp");
    expect(welcomePhotoLargeSrc("/images/welcome-banner.jpg")).toBe(
      "/images/welcome-banner.jpg"
    );
    expect(welcomePhotoLargeSrc("/api/uploads/welcome/hero.jpg")).toBe(
      "/api/uploads/welcome/hero.jpg"
    );
  });
});

describe("photo focal preset (parity pass, 2026-12-01)", () => {
  it("defaults to center for stored content without a focal", () => {
    const resolved = resolveWelcomeContent(
      JSON.stringify({ photo: "/x.jpg", heading: "Hi" })
    );
    expect(resolved.photoFocal).toBe("center");
  });

  it("keeps a stored focal and rejects junk values", () => {
    expect(
      resolveWelcomeContent(JSON.stringify({ photoFocal: "top" })).photoFocal
    ).toBe("top");
    expect(
      resolveWelcomeContent(JSON.stringify({ photoFocal: "left" })).photoFocal
    ).toBe("center");
  });

  it("normalize always emits a valid focal", () => {
    const normalized = normalizeWelcomeContent({
      ...EMPTY_WELCOME,
      photoFocal: "bottom",
    });
    expect(normalized.photoFocal).toBe("bottom");
  });
});
