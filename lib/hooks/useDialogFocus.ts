import { useEffect, useRef, type RefObject } from "react";

/**
 * Focus management for modal dialogs (Sheet, Modal) — bug-hunt
 * pass4-seams R1. A dialog that claims aria-modal must behave
 * like one for keyboard / assistive-tech users:
 *   - focus moves into the panel when it opens,
 *   - Tab / Shift+Tab cycle inside the panel (never out to the
 *     page behind the backdrop),
 *   - Escape closes (when the dialog offers a close callback),
 *   - focus returns to the element that opened it on close.
 *
 * Stacked dialogs: only the topmost dialog handles keys, so a
 * sheet opened over another sheet traps within itself and
 * Escape closes one layer at a time. "Topmost" is resolved by
 * DOM nesting first (a dialog inside another dialog's panel is
 * on top), then by open order for siblings — so it holds even
 * when nested dialogs mount in the same commit.
 *
 * Native <dialog> elements (PhotoLibraryPicker etc.) run their
 * own modal focus handling; while focus is inside one, this
 * hook stays out of the way.
 *
 * The opener is captured during render, not in an effect:
 * children with autoFocus take focus during commit, before any
 * effect runs, so an effect-time capture would record the
 * dialog's own field as the "opener" and restore would no-op.
 * (lib/hooks/useFocusRestore captures in an effect and has that
 * limitation; dialogs with autoFocus children need this one.)
 */

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([type='hidden'])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
].join(", ");

export function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(
    container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
  ).filter((el) => {
    if (el.tabIndex < 0) return false;
    if (el.getAttribute("aria-hidden") === "true") return false;
    if (el.closest("[hidden]")) return false;
    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden") return false;
    return true;
  });
}

let nextDialogId = 0;
const dialogStack: number[] = [];
const dialogPanels = new Map<number, RefObject<HTMLElement | null>>();

function isTopmostDialog(id: number): boolean {
  const mine = dialogPanels.get(id)?.current;
  if (!mine) return false;
  let topmost = true;
  for (const [otherId, ref] of dialogPanels) {
    if (otherId === id) continue;
    const other = ref.current;
    if (!other) continue;
    if (mine.contains(other)) return false; // a dialog nested inside me is on top
    if (!other.contains(mine)) {
      // Siblings: the one opened later is on top.
      if (dialogStack.indexOf(otherId) > dialogStack.indexOf(id)) topmost = false;
    }
  }
  return topmost;
}

interface UseDialogFocusOptions {
  /** The dialog panel element. Must be focusable (tabIndex={-1}) — it takes initial focus. */
  panelRef: RefObject<HTMLElement | null>;
  /** Whether the dialog is open. Sheet mounts only when open; Modal toggles. */
  open?: boolean;
  /** Called on Escape (topmost dialog only). Omit for dialogs that must not dismiss. */
  onEscape?: () => void;
}

export function useDialogFocus({
  panelRef,
  open = true,
  onEscape,
}: UseDialogFocusOptions): void {
  const idRef = useRef(0);
  if (idRef.current === 0) {
    nextDialogId += 1;
    idRef.current = nextDialogId;
  }

  const onEscapeRef = useRef(onEscape);
  onEscapeRef.current = onEscape;

  // Capture the opener during the render that opens the dialog —
  // see header comment (autoFocus children win the effect race).
  const triggerRef = useRef<HTMLElement | null>(null);
  const capturedRef = useRef(false);
  if (open && !capturedRef.current && typeof document !== "undefined") {
    triggerRef.current = document.activeElement as HTMLElement | null;
    capturedRef.current = true;
  }
  if (!open) capturedRef.current = false;

  useEffect(() => {
    if (!open) return;
    const id = idRef.current;
    dialogStack.push(id);
    dialogPanels.set(id, panelRef);

    const panel = panelRef.current;
    if (panel && !panel.contains(document.activeElement)) {
      panel.focus({ preventScroll: true });
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (!isTopmostDialog(id) || e.defaultPrevented) return;
      const active = document.activeElement as HTMLElement | null;
      // A native <dialog> (e.g. the photo picker) owns its own keys.
      if (active && active.closest("dialog")) return;

      if (e.key === "Escape") {
        onEscapeRef.current?.();
        return;
      }
      if (e.key !== "Tab") return;

      const panelEl = panelRef.current;
      if (!panelEl) return;
      const focusables = getFocusableElements(panelEl);
      if (focusables.length === 0) {
        e.preventDefault();
        panelEl.focus({ preventScroll: true });
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (!active || active === panelEl || !panelEl.contains(active)) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus({ preventScroll: true });
      } else if (e.shiftKey && active === first) {
        e.preventDefault();
        last.focus({ preventScroll: true });
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus({ preventScroll: true });
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      const idx = dialogStack.indexOf(id);
      if (idx !== -1) dialogStack.splice(idx, 1);
      dialogPanels.delete(id);
      const trigger = triggerRef.current;
      if (trigger && trigger !== document.body && trigger.isConnected) {
        trigger.focus({ preventScroll: true });
      }
    };
  }, [open, panelRef]);
}
