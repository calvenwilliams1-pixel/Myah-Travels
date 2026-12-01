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

// Wiring audit B1 (2026-11-30): the frame renders the post title as
// its own H1 and then PostRenderer — which used to render the
// phone's synced level-1 title block as a second H1, so the preview
// (and the public page, same structure) showed the title twice.
// The frame now passes postTitle through and the duplicate block
// is skipped.
describe("PostPreviewFrame duplicate-title guard (audit B1)", () => {
  function phoneBlocks(title: string, bodyText: string): BlockData[] {
    const parsed = parseMobilePostContent(createMobilePostContent(title));
    if (parsed.kind !== "blocks") throw new Error("expected blocks parse");
    return parsed.blocks.map((b) =>
      b.type === "body"
        ? {
            ...b,
            data: {
              tiptapJson: serializeBodyContent(
                JSON.stringify({
                  type: "doc",
                  content: [
                    { type: "paragraph", content: [{ type: "text", text: bodyText }] },
                  ],
                })
              ),
            },
          }
        : b
    );
  }

  it("phone-shaped post shows the title exactly once", () => {
    render(
      <PostPreviewFrame
        title="My review"
        dateString={null}
        blocks={phoneBlocks("My review", "Wrote this on the phone.")}
        template={TEMPLATE}
      />
    );
    const h1s = screen.getAllByRole("heading", { level: 1 });
    expect(h1s).toHaveLength(1);
    expect(h1s[0].textContent).toBe("My review");
    expect(screen.getByText("Wrote this on the phone.")).toBeTruthy();
  });

  it("legacy post without a title block still shows the frame title once", () => {
    const blocks = phoneBlocks("Legacy title", "Old words.").filter(
      (b) => b.type !== "title"
    );
    render(
      <PostPreviewFrame
        title="Legacy title"
        dateString={null}
        blocks={blocks}
        template={TEMPLATE}
      />
    );
    const h1s = screen.getAllByRole("heading", { level: 1 });
    expect(h1s).toHaveLength(1);
    expect(h1s[0].textContent).toBe("Legacy title");
    expect(screen.getByText("Old words.")).toBeTruthy();
  });
});
