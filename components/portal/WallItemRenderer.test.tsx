import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import React from "react";
import WallItemRenderer from "./WallItemRenderer";

/**
 * Golden checks: pre-0043 rows (displayMode NULL) must render the
 * way they did before card/full existed — images full-width inline,
 * text fully visible, PDFs as cards.
 */

function item(extra: Record<string, unknown>) {
  return {
    id: 1,
    sourceType: "library",
    resolvedTitle: "Sample",
    resolvedDescription: null,
    resolvedType: "text",
    resolvedCategory: "guide",
    resolvedFilePath: null,
    resolvedTextContent: null,
    displayMode: null,
    ...extra,
  };
}

describe("WallItemRenderer golden (NULL displayMode)", () => {
  it("image renders full-width inline with an Enlarge affordance", () => {
    const { container } = render(
      <WallItemRenderer
        item={item({ resolvedType: "image", resolvedFilePath: "general/beach.webp" })}
      />
    );
    const img = container.querySelector("img");
    expect(img?.getAttribute("src")).toBe("/api/uploads/general/beach.webp");
    expect(img?.className).toContain("w-full");
    expect(screen.getByRole("button", { name: "Enlarge Sample" })).toBeTruthy();
  });

  it("text renders fully inline (no clamp, no Read more)", () => {
    render(
      <WallItemRenderer
        item={item({ resolvedType: "text", resolvedTextContent: "All the details here." })}
      />
    );
    expect(screen.getByText("All the details here.")).toBeTruthy();
    expect(screen.queryByText("Read more")).toBeNull();
  });

  it("pdf renders as a card with View + Download", () => {
    render(
      <WallItemRenderer
        item={item({ resolvedType: "pdf", resolvedFilePath: "general/map.pdf" })}
      />
    );
    expect(screen.getByText("View")).toBeTruthy();
    expect(screen.getByText("Download")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Open Sample" })).toBeTruthy();
  });

  it("office files stay download-only with the explainer", () => {
    render(
      <WallItemRenderer
        item={item({ resolvedType: "pdf", resolvedFilePath: "general/plan.docx" })}
      />
    );
    expect(screen.getByText(/Word document: download to open/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Open Sample" })).toBeNull();
  });
});

describe("WallItemRenderer card modes", () => {
  it("card text clamps with a Read more affordance", () => {
    render(
      <WallItemRenderer
        item={item({
          resolvedType: "text",
          resolvedTextContent: "Long text that clamps.",
          displayMode: "card",
        })}
      />
    );
    expect(screen.getByText("Read more")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Read more: Sample" })).toBeTruthy();
  });

  it("card image renders a thumbnail row", () => {
    const { container } = render(
      <WallItemRenderer
        item={item({
          resolvedType: "image",
          resolvedFilePath: "general/beach.webp",
          displayMode: "card",
        })}
      />
    );
    const img = container.querySelector("img");
    expect(img?.className).toContain("h-16");
    expect(screen.getByText("Tap to enlarge")).toBeTruthy();
  });
});
