import { describe, it, expect } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import React from "react";
import NoticeStrip, { type PortalWallNotice } from "./NoticeStrip";

function notice(id: number, extra?: Partial<PortalWallNotice>): PortalWallNotice {
  return {
    id,
    title: `Notice ${id}`,
    content: `Body of notice ${id}`,
    isPinned: false,
    createdAt: "2026-11-30T12:00:00Z",
    ...extra,
  };
}

describe("NoticeStrip", () => {
  it("renders nothing with no notices (existing walls unchanged)", () => {
    const { container } = render(<NoticeStrip notices={[]} />);
    expect(container.firstChild).toBeNull();
  });

  it("shows the first three and hides the rest behind Earlier notices", () => {
    render(<NoticeStrip notices={[notice(1), notice(2), notice(3), notice(4), notice(5)]} />);
    expect(screen.getByText("Notice 1")).toBeTruthy();
    expect(screen.getByText("Notice 3")).toBeTruthy();
    // Older notices are in the DOM (print shows them) but hidden on screen.
    const earlier = screen.getByText("Notice 4").closest(".wall-earlier-notices");
    expect(earlier?.className).toContain("hidden");
    fireEvent.click(screen.getByRole("button", { name: "Earlier notices (2)" }));
    expect(earlier?.className).not.toContain("hidden");
  });

  it("pinned notices show in full with a Pinned label; unpinned clamp until tapped", () => {
    render(
      <NoticeStrip
        notices={[
          notice(1, { isPinned: true, content: "Pinned body" }),
          notice(2, { content: "Unpinned body" }),
        ]}
      />
    );
    expect(screen.getByText("Pinned")).toBeTruthy();
    const pinnedBody = screen.getByText("Pinned body").closest("div");
    expect(pinnedBody?.className).not.toContain("line-clamp-2");
    const unpinnedBody = screen.getByText("Unpinned body").closest("div");
    expect(unpinnedBody?.className).toContain("line-clamp-2");
    fireEvent.click(screen.getByRole("button", { name: "Read notice: Notice 2" }));
    expect(unpinnedBody?.className).not.toContain("line-clamp-2");
  });

  it("urgent notices carry an Important badge; others don't", () => {
    render(
      <NoticeStrip
        notices={[
          notice(1, { isUrgent: true, title: "Urgent one" }),
          notice(2, { title: "Calm one" }),
        ]}
      />
    );
    expect(screen.getByText("Important")).toBeTruthy();
    expect(screen.getAllByText("Important")).toHaveLength(1);
  });

  it("renders content as plain text (HTML is escaped, URLs link)", () => {
    render(
      <NoticeStrip
        notices={[
          notice(1, {
            isPinned: true,
            content: "<b>not bold</b> see https://example.com/x for details",
          }),
        ]}
      />
    );
    expect(screen.getByText(/<b>not bold<\/b>/)).toBeTruthy();
    const link = screen.getByRole("link", { name: "https://example.com/x" });
    expect(link.getAttribute("href")).toBe("https://example.com/x");
  });
});
