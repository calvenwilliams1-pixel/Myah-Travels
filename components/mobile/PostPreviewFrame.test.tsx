// PostPreviewFrame early-state tests (2026-11-30, Cal's hands-on
// test): a post with no title previewed as a near-blank page.
// Empty title → "Untitled"; no title AND no writing → friendly
// one-liner instead of a blank frame.

import React from "react";
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import PostPreviewFrame from "./PostPreviewFrame";
import { createMobilePostContent, parseMobilePostContent } from "@/lib/posts/mobile-content";
import { serializeBodyContent } from "@/lib/editor/body-content";
import type { BlockData, Template } from "@/types/blocks";

const TEMPLATE: Template = {
  id: "story",
  name: "Story",
  description: "",
  sections: [],
  themeVariant: "minimal",
};

function blocksWithBody(text: string): BlockData[] {
  const parsed = parseMobilePostContent(createMobilePostContent(""));
  if (parsed.kind !== "blocks") throw new Error("expected blocks parse");
  return parsed.blocks.map((b) =>
    b.type === "body"
      ? {
          ...b,
          data: {
            tiptapJson: serializeBodyContent(
              JSON.stringify({
                type: "doc",
                content: text
                  ? [{ type: "paragraph", content: [{ type: "text", text }] }]
                  : [{ type: "paragraph" }],
              })
            ),
          },
        }
      : b
  );
}

describe("PostPreviewFrame early states", () => {
  it("shows Untitled when the title is empty but there is writing", () => {
    render(
      <PostPreviewFrame
        title=""
        dateString={null}
        blocks={blocksWithBody("testing")}
        template={TEMPLATE}
      />
    );
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Untitled");
    expect(screen.getByText("testing")).toBeTruthy();
  });

  it("shows the one-liner when title and body are both empty", () => {
    render(
      <PostPreviewFrame
        title=""
        dateString={null}
        blocks={blocksWithBody("")}
        template={TEMPLATE}
      />
    );
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Untitled");
    expect(
      screen.getByText("Nothing to preview yet. Add a title or some writing first.")
    ).toBeTruthy();
  });

  it("shows the real title and body when both exist", () => {
    render(
      <PostPreviewFrame
        title="Japan in bloom"
        dateString={null}
        blocks={blocksWithBody("Sakura season.")}
        template={TEMPLATE}
      />
    );
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Japan in bloom");
    expect(screen.getByText("Sakura season.")).toBeTruthy();
    expect(screen.queryByText(/Nothing to preview yet/)).toBeNull();
  });

  it("keeps the content-unavailable fallback when blocks are null", () => {
    render(
      <PostPreviewFrame title="" dateString={null} blocks={null} template={null} />
    );
    expect(screen.getByText("Content unavailable.")).toBeTruthy();
  });
});
