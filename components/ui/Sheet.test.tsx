// Sheet anatomy (UI round 2, 2026-12-01): grabber + centered
// title, scrollable body, sticky footer, backdrop close only
// when onClose is passed.
//
// Focus management (pass4-seams R1): focus enters the panel on
// open, Tab cycles inside, Escape closes when onClose is passed,
// focus returns to the opener on unmount.

import React, { useState } from "react";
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

function SheetHarness({ withOnClose = true }: { withOnClose?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open sheet
      </button>
      {open && (
        <Sheet
          title="Harness"
          onClose={withOnClose ? () => setOpen(false) : undefined}
          footer={<button type="button">Save</button>}
        >
          <input aria-label="Name" />
          <button type="button">Body action</button>
        </Sheet>
      )}
    </>
  );
}

function openHarness() {
  const trigger = screen.getByRole("button", { name: "Open sheet" });
  trigger.focus();
  fireEvent.click(trigger);
  return trigger;
}

describe("Sheet focus management (pass4-seams R1)", () => {
  it("moves focus into the panel on open", () => {
    render(<SheetHarness />);
    const trigger = openHarness();
    const dialog = screen.getByRole("dialog");
    expect(document.activeElement).not.toBe(trigger);
    expect(dialog.contains(document.activeElement)).toBe(true);
    // The panel itself (tabIndex -1) takes initial focus.
    expect(document.activeElement?.getAttribute("tabindex")).toBe("-1");
  });

  it("does not steal focus from an autoFocus child", () => {
    render(
      <Sheet title="Note">
        <input aria-label="Field" autoFocus />
      </Sheet>
    );
    expect(document.activeElement).toBe(screen.getByLabelText("Field"));
  });

  it("Tab from the panel goes to the first focusable control", () => {
    render(<SheetHarness />);
    openHarness();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Close" }));
  });

  it("Tab wraps from the last control back to the first", () => {
    render(<SheetHarness />);
    openHarness();
    screen.getByRole("button", { name: "Save" }).focus();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Close" }));
  });

  it("Shift+Tab wraps from the first control to the last", () => {
    render(<SheetHarness />);
    openHarness();
    screen.getByRole("button", { name: "Close" }).focus();
    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Save" }));
  });

  it("Tab in the middle is left to the browser (not hijacked)", () => {
    render(<SheetHarness />);
    openHarness();
    const input = screen.getByLabelText("Name");
    input.focus();
    fireEvent.keyDown(document, { key: "Tab" });
    // jsdom does not move focus on Tab; the point is the trap did
    // not yank it to a boundary control.
    expect(document.activeElement).toBe(input);
  });

  it("Escape closes when onClose is passed", () => {
    render(<SheetHarness />);
    openHarness();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("Escape does not close when onClose is omitted (guarded sheets)", () => {
    render(<SheetHarness withOnClose={false} />);
    openHarness();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("returns focus to the opener on close", () => {
    render(<SheetHarness />);
    const trigger = openHarness();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("nested sheet: Escape closes only the inner sheet, Tab stays inside it", () => {
    const outerClose = vi.fn();
    const innerClose = vi.fn();
    render(
      <Sheet title="Outer" onClose={outerClose}>
        <button type="button">Outer action</button>
        <Sheet title="Inner" onClose={innerClose}>
          <button type="button">Inner action</button>
        </Sheet>
      </Sheet>
    );
    // Tab wraps within the inner sheet (Close X <-> Inner action).
    screen.getByRole("button", { name: "Inner action" }).focus();
    fireEvent.keyDown(document, { key: "Tab" });
    const innerDialog = screen.getByRole("dialog", { name: "Inner" });
    expect(innerDialog.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(
      screen.getByRole("button", { name: "Outer action" })
    );

    fireEvent.keyDown(document, { key: "Escape" });
    expect(innerClose).toHaveBeenCalledTimes(1);
    expect(outerClose).not.toHaveBeenCalled();
  });
});
