import { describe, it, expect } from "vitest";
import { sectionsFromLayout, isValidLayout, isLayoutTemplate } from "./layout";
import type { Template, TemplateSection } from "@/types/blocks";

describe("isLayoutTemplate", () => {
  const base: Template = {
    id: "x",
    name: "X",
    description: "",
    themeVariant: "minimal",
    sections: [],
  };

  it("is true when the template carries a non-empty layout", () => {
    expect(isLayoutTemplate({ ...base, layout: ["title", "body"] })).toBe(true);
  });

  it("is false for rules-only templates, empty layouts and nothing", () => {
    expect(isLayoutTemplate(base)).toBe(false);
    expect(isLayoutTemplate({ ...base, layout: [] })).toBe(false);
    expect(isLayoutTemplate(null)).toBe(false);
    expect(isLayoutTemplate(undefined)).toBe(false);
  });
});

describe("sectionsFromLayout", () => {
  it("groups duplicates in first-appearance order, all required", () => {
    const sections = sectionsFromLayout(["title", "hero", "body", "quote", "body"]);
    expect(sections.map((s) => s.type)).toEqual(["title", "hero", "body", "quote"]);
    expect(sections.find((s) => s.type === "body")?.maxCount).toBe(2);
    expect(sections.every((s) => s.state === "required")).toBe(true);
  });

  it("handles a single block", () => {
    const sections = sectionsFromLayout(["body"]);
    expect(sections).toHaveLength(1);
    expect(sections[0].maxCount).toBe(1);
  });
});

describe("isValidLayout", () => {
  it("accepts a clean layout", () => {
    expect(isValidLayout(["title", "body", "body"])).toBe(true);
  });

  it("rejects junk", () => {
    expect(isValidLayout([])).toBe(false);
    expect(isValidLayout(["title", "nope"])).toBe(false);
    expect(isValidLayout("title")).toBe(false);
    expect(isValidLayout(null)).toBe(false);
    expect(isValidLayout(Array(61).fill("body"))).toBe(false);
  });
});

describe("sectionsFromLayout with existing sections (R9)", () => {
  const existing: TemplateSection[] = [
    { id: "s-title", type: "title", label: "Headline", state: "required", maxCount: 1 },
    { id: "s-body", type: "body", label: "Story", state: "required", maxCount: 99 },
    { id: "s-quote", type: "quote", label: "Pull Quote", state: "optional", maxCount: 5 },
    { id: "s-gallery", type: "gallery", label: "Photos", state: "optional", maxCount: 3 },
  ];

  it("preserves state, label, maxCount and id per type", () => {
    const sections = sectionsFromLayout(["title", "quote", "body", "gallery"], existing);
    expect(sections.map((s) => s.type)).toEqual(["title", "quote", "body", "gallery"]);
    expect(sections.find((s) => s.type === "quote")).toEqual({
      id: "s-quote",
      type: "quote",
      label: "Pull Quote",
      state: "optional",
      maxCount: 5,
    });
    expect(sections.find((s) => s.type === "gallery")?.state).toBe("optional");
    expect(sections.find((s) => s.type === "body")?.maxCount).toBe(99);
    expect(sections.find((s) => s.type === "title")?.label).toBe("Headline");
  });

  it("raises maxCount to the layout count when the layout exceeds the old cap", () => {
    const tight: TemplateSection[] = [
      { id: "s-body", type: "body", label: "Story", state: "required", maxCount: 2 },
      { id: "s-quote", type: "quote", label: "Pull Quote", state: "optional", maxCount: 1 },
    ];
    const sections = sectionsFromLayout(["body", "body", "body", "body", "quote", "quote", "quote"], tight);
    expect(sections.find((s) => s.type === "body")?.maxCount).toBe(4);
    const quote = sections.find((s) => s.type === "quote");
    expect(quote?.maxCount).toBe(3);
    expect(quote?.state).toBe("optional");
    expect(quote?.label).toBe("Pull Quote");
  });

  it("defaults a type newly appearing in the layout to required, blank label", () => {
    const sections = sectionsFromLayout(["title", "body", "verdict"], existing);
    expect(sections.find((s) => s.type === "verdict")).toEqual({
      id: "layout-verdict",
      type: "verdict",
      label: "",
      state: "required",
      maxCount: 1,
    });
  });

  it("drops rules for types removed from the layout", () => {
    const sections = sectionsFromLayout(["title", "body"], existing);
    expect(sections.map((s) => s.type)).toEqual(["title", "body"]);
  });

  it("without existing sections keeps the old all-required derivation", () => {
    expect(sectionsFromLayout(["title", "body"], [])).toEqual([
      { id: "layout-title", type: "title", label: "", state: "required", maxCount: 1 },
      { id: "layout-body", type: "body", label: "", state: "required", maxCount: 1 },
    ]);
    expect(sectionsFromLayout(["body"], undefined)[0].state).toBe("required");
  });

  it("a stored disabled state does not survive into the layout (defaults required)", () => {
    const withDisabled: TemplateSection[] = [
      { id: "s-quote", type: "quote", label: "Pull Quote", state: "disabled", maxCount: 5 },
    ];
    const sections = sectionsFromLayout(["quote"], withDisabled);
    expect(sections[0].state).toBe("required");
  });
});
