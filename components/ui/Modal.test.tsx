// Modal focus management (pass4-seams R1): parity with Sheet —
// focus enters the panel on open, Tab cycles inside, Escape
// closes, focus returns to the opener on close.

import React, { useState } from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { Modal } from "./Modal";

function ModalHarness() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open modal
      </button>
      <Modal
        isOpen={open}
        onClose={() => setOpen(false)}
        title="Harness"
        footer={<button type="button">Confirm</button>}
      >
        <input aria-label="Name" />
      </Modal>
    </>
  );
}

function openHarness() {
  const trigger = screen.getByRole("button", { name: "Open modal" });
  trigger.focus();
  fireEvent.click(trigger);
  return trigger;
}

describe("Modal", () => {
  it("renders nothing while closed", () => {
    render(<ModalHarness />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("locks body scroll while open", () => {
    render(<ModalHarness />);
    openHarness();
    expect(document.body.style.overflow).toBe("hidden");
    fireEvent.click(screen.getByRole("button", { name: "Close modal" }));
    expect(document.body.style.overflow).toBe("auto");
  });

  it("moves focus into the panel on open", () => {
    render(<ModalHarness />);
    const trigger = openHarness();
    const dialog = screen.getByRole("dialog");
    expect(document.activeElement).not.toBe(trigger);
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(document.activeElement?.getAttribute("tabindex")).toBe("-1");
  });

  it("Tab wraps from the last control back to the first", () => {
    render(<ModalHarness />);
    openHarness();
    screen.getByRole("button", { name: "Confirm" }).focus();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Close modal" })
    );
  });

  it("Shift+Tab wraps from the first control to the last", () => {
    render(<ModalHarness />);
    openHarness();
    screen.getByRole("button", { name: "Close modal" }).focus();
    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Confirm" })
    );
  });

  it("Escape closes", () => {
    const onClose = vi.fn();
    render(
      <Modal isOpen onClose={onClose} title="T">
        x
      </Modal>
    );
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("returns focus to the opener on close", () => {
    render(<ModalHarness />);
    const trigger = openHarness();
    fireEvent.click(screen.getByRole("button", { name: "Close modal" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });
});
