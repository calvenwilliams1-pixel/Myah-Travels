// Sheet anatomy (UI round 2, 2026-12-01): grabber + centered
// title, scrollable body, sticky footer, backdrop close only
// when onClose is passed.

import React from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { Sheet } from "./Sheet";

describe("Sheet", () => {
  it("renders title, body and footer", () => {
    render(
      <Sheet title="Add a traveller" footer={<button type="button">Add traveller</button>}>
        <p>Form fields</p>
      </Sheet>
    );
    expect(screen.getByRole("dialog", { name: "Add a traveller" })).toBeTruthy();
    expect(screen.getByText("Form fields")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add traveller" })).toBeTruthy();
  });

  it("shows the grabber handle", () => {
    const { container } = render(<Sheet title="Photo">x</Sheet>);
    expect(container.querySelector(".bg-ui-border-strong")).toBeTruthy();
  });

  it("backdrop click closes only when onClose is passed", () => {
    const onClose = vi.fn();
    const { container } = render(
      <Sheet title="Photo" onClose={onClose}>
        x
      </Sheet>
    );
    fireEvent.click(container.querySelector(".animate-fade-in") as Element);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("no backdrop close and no X when onClose is omitted", () => {
    const { container } = render(<Sheet title="Edit note">x</Sheet>);
    fireEvent.click(container.querySelector(".animate-fade-in") as Element);
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
  });

  it("renders the default X when onClose is passed without trailing", () => {
    const onClose = vi.fn();
    render(
      <Sheet title="Photo" onClose={onClose}>
        x
      </Sheet>
    );
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("leading and trailing slots replace the default X", () => {
    render(
      <Sheet
        title="Edit Quote"
        onClose={vi.fn()}
        leading={<button type="button">Cancel</button>}
        trailing={<button type="button">Done</button>}
      >
        x
      </Sheet>
    );
    expect(screen.getByRole("button", { name: "Cancel" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Done" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
  });

  it("locks body scroll while open and restores it after", () => {
    const { unmount } = render(<Sheet title="Photo">x</Sheet>);
    expect(document.body.style.overflow).toBe("hidden");
    unmount();
    expect(document.body.style.overflow).toBe("");
  });
});
