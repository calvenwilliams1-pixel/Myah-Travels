"use client";

// Per-block edit sheet (blocks-editable plan, 2026-11-30). One
// section at a time, full-height, Cancel/Done in a sticky TOP
// header (the Android keyboard covers bottom bars), centered
// panel on tablet. Sheet edits are a local transaction: they live
// in sheet state + a localStorage draft and only reach the post
// when she taps Done (the editor then autosaves drafts / waits
// for explicit Save on published posts).
//
// Android back closes the sheet through the dirty guard via a
// #section history sentinel (same pattern as the preview
// overlay). Remove lives at the sheet bottom — one target, one
// action.

import React, { useEffect, useRef, useState } from "react";
import type { BlockData } from "@/types/blocks";
import { readDraft, writeDraft, clearDraft } from "@/lib/drafts";
import { hashBlockData, canonicalBlockJson } from "@/lib/blocks/block-hash";
import { isEditablePhoneBlockType } from "@/lib/blocks/limits";
import { bodyDocOf, isRoundTripStable } from "@/lib/posts/mobile-content";
import { Sheet } from "@/components/ui/Sheet";
import { CTA_PRIMARY, CTA_SECONDARY } from "@/components/ui/cta-classes";
import QuickFactsForm from "./QuickFactsForm";
import ProsConsForm from "./ProsConsForm";
import VerdictForm from "./VerdictForm";
import CalloutForm from "./CalloutForm";
import QuoteForm from "./QuoteForm";
import ImageForm from "./ImageForm";
import GalleryForm from "./GalleryForm";
import BodyForm from "./BodyForm";

interface BlockDraft {
  baseHash: string;
  data: Record<string, unknown>;
  ts: number;
}

export interface BlockEditSheetProps {
  block: BlockData;
  label: string;
  isPublished: boolean;
  draftKey: string;
  /** Local commit of the edited data; parent closes the sheet. */
  onDone: (data: Record<string, unknown>) => void;
  /** Remove this section entirely (parent closes + removes). */
  onRemove: () => void;
  /** Cancel/discard — parent unmounts the sheet. */
  onClose: () => void;
  /** Save/add error to show inside the sheet (R9 pending add). */
  error?: string | null;
  /** Retry the failed add; shown with `error` when provided. */
  onRetry?: () => void;
  /** A retry is in flight — Try again waits for it. */
  retryBusy?: boolean;
  /**
   * Gate for Done (R9): when provided, Done first awaits
   * this; false keeps the sheet open with its draft intact
   * instead of committing into the void.
   */
  onBeforeDone?: () => Promise<boolean>;
}

function cloneData(data: unknown): Record<string, unknown> {
  try {
    return JSON.parse(JSON.stringify(data ?? {})) as Record<string, unknown>;
  } catch {
    return {};
  }
}

export default function BlockEditSheet({
  block,
  label,
  isPublished,
  draftKey,
  onDone,
  onRemove,
  onClose,
  error,
  onRetry,
  retryBusy,
  onBeforeDone,
}: BlockEditSheetProps) {
  // Editable types edit in-sheet; a body ("Text section") edits
  // only when its doc passes the round-trip fidelity gate
  // (multi-body plan) — otherwise it stays locked, never
  // rewritten through TipTap normalization. Decided once at
  // mount: the sheet is keyed per block and its data is a local
  // transaction from here on.
  const [editable] = useState(
    () =>
      isEditablePhoneBlockType(block.type) ||
      (block.type === "body" && isRoundTripStable(bodyDocOf(block)))
  );
  const [data, setData] = useState<Record<string, unknown>>(() =>
    cloneData(block.data)
  );
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [restoreNote, setRestoreNote] = useState(false);
  const [mismatchDraft, setMismatchDraft] = useState<BlockDraft | null>(null);
  const [busy, setBusy] = useState(false);
  const [donePending, setDonePending] = useState(false);

  const initialRef = useRef(cloneData(block.data));
  const dataRef = useRef(data);
  dataRef.current = data;
  const pushedRef = useRef(false);
  const closedRef = useRef(false);
  // What to do once the #section sentinel is popped: commit the
  // edit, remove the section, or just close.
  const pendingActionRef = useRef<"done" | "remove" | "close" | null>(null);
  const draftTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;
  const onRemoveRef = useRef(onRemove);
  onRemoveRef.current = onRemove;

  const dirty =
    editable && canonicalBlockJson(data) !== canonicalBlockJson(initialRef.current);
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;

  // Draft restore on mount.
  useEffect(() => {
    if (!editable) return;
    const draft = readDraft<BlockDraft>(draftKey);
    if (!draft || !draft.data) return;
    if (draft.baseHash === hashBlockData(initialRef.current)) {
      setData(cloneData(draft.data));
      setRestoreNote(true);
    } else {
      setMismatchDraft(draft);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Debounced draft write while dirty; cleared when back to clean.
  useEffect(() => {
    if (!editable) return;
    if (draftTimerRef.current) clearTimeout(draftTimerRef.current);
    draftTimerRef.current = setTimeout(() => {
      if (dirtyRef.current) {
        writeDraft(draftKey, {
          baseHash: hashBlockData(initialRef.current),
          data: dataRef.current,
          ts: Date.now(),
        } satisfies BlockDraft);
      } else {
        clearDraft(draftKey);
      }
    }, 500);
    return () => {
      if (draftTimerRef.current) clearTimeout(draftTimerRef.current);
    };
  }, [data, draftKey, editable]);

  // Synchronous stash on background/kill (multi-body plan): the
  // debounced write above can lose the last keystrokes when the
  // phone sleeps or the tab is killed — flush immediately.
  useEffect(() => {
    if (!editable) return;
    const flush = () => {
      if (dirtyRef.current) {
        writeDraft(draftKey, {
          baseHash: hashBlockData(initialRef.current),
          data: dataRef.current,
          ts: Date.now(),
        } satisfies BlockDraft);
      }
    };
    const onVis = () => {
      if (document.visibilityState === "hidden") flush();
    };
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("pagehide", flush);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("pagehide", flush);
    };
  }, [draftKey, editable]);

  const runPendingAction = () => {
    if (closedRef.current) return;
    closedRef.current = true;
    const action = pendingActionRef.current ?? "close";
    pendingActionRef.current = null;
    if (action === "done") onDoneRef.current(dataRef.current);
    else if (action === "remove") onRemoveRef.current();
    else onCloseRef.current();
  };

  // Close by popping our sentinel when we pushed one; the popstate
  // handler then runs the pending action. When the sentinel was
  // already consumed (Android back), act immediately.
  const finishClose = (action: "done" | "remove" | "close") => {
    if (closedRef.current) return;
    pendingActionRef.current = action;
    if (pushedRef.current && window.location.hash === "#section") {
      pushedRef.current = false;
      window.history.back();
    } else {
      runPendingAction();
    }
  };

  const requestClose = () => {
    if (closedRef.current) return;
    if (dirtyRef.current) {
      setConfirmDiscard(true);
      // If Android back already consumed our sentinel, re-push so
      // the next back press stays in the sheet while she decides.
      if (!pushedRef.current && window.location.hash !== "#section") {
        window.history.pushState(null, "", "#section");
        pushedRef.current = true;
      }
      return;
    }
    clearDraft(draftKey);
    finishClose("close");
  };
  const requestCloseRef = useRef(requestClose);
  requestCloseRef.current = requestClose;

  // #section sentinel: Android back closes the sheet, not the editor.
  useEffect(() => {
    // A reload with the sheet open leaves a stale #section in the
    // URL; strip it first so our back-pop can't land on it and be
    // mistaken for "still in the sheet".
    if (window.location.hash === "#section") {
      window.history.replaceState(
        null,
        "",
        window.location.pathname + window.location.search
      );
    }
    window.history.pushState(null, "", "#section");
    pushedRef.current = true;
    const onPop = () => {
      if (window.location.hash === "#section") return;
      pushedRef.current = false;
      if (pendingActionRef.current) {
        runPendingAction();
      } else {
        requestCloseRef.current();
      }
    };
    window.addEventListener("popstate", onPop);
    return () => {
      window.removeEventListener("popstate", onPop);
      if (window.location.hash === "#section") {
        window.history.replaceState(
          null,
          "",
          window.location.pathname + window.location.search
        );
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleDone() {
    if (donePending) return;
    // Pending-add gate (R9): land the add first; on failure
    // the sheet stays open and the stash stays put.
    if (onBeforeDone) {
      setDonePending(true);
      let ok = false;
      try {
        ok = await onBeforeDone();
      } catch {
        ok = false;
      }
      if (!ok) {
        setDonePending(false);
        return;
      }
    }
    clearDraft(draftKey);
    finishClose("done");
  }

  function handleDiscard() {
    clearDraft(draftKey);
    finishClose("close");
  }

  function keepPhoneDraft() {
    if (!mismatchDraft) return;
    setData(cloneData(mismatchDraft.data));
    setMismatchDraft(null);
  }

  function useComputerDraft() {
    clearDraft(draftKey);
    setMismatchDraft(null);
  }

  const formProps = { data, onChange: setData, onBusyChange: setBusy };

  return (
    <Sheet
      title={`Edit ${label}`}
      ariaLabel={`Edit ${label}`}
      zClass="z-[70]"
      tall
      tabletCentered
      bodyClassName="px-4 py-4"
      leading={
            <button
              type="button"
              onClick={requestClose}
              className="font-sans text-ui-secondary font-medium text-ui-text min-h-11 px-2 rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              Cancel
            </button>
          }
      trailing={
        editable ? (
          <button
            type="button"
            onClick={handleDone}
            disabled={busy || donePending}
            className="font-sans text-ui-secondary font-semibold text-[var(--color-primary-text)] min-h-11 px-2 rounded-ui-sm disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            Done
          </button>
        ) : undefined
      }
      footer={
        confirmDiscard ? (
          <div>
            <p className="font-sans text-ui-secondary font-medium text-ui-text mb-2">
              Discard changes to this section?
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setConfirmDiscard(false)}
                className={`${CTA_PRIMARY} flex-1`}
              >
                Keep editing
              </button>
              <button
                type="button"
                onClick={handleDiscard}
                className={`${CTA_SECONDARY} flex-1`}
              >
                Discard
              </button>
            </div>
          </div>
        ) : undefined
      }
    >
          {restoreNote && (
            <p className="text-ui-secondary text-ui-muted bg-canvas border border-ui-border rounded-ui px-3 py-2 mb-3">
              Picked up where you left off.
            </p>
          )}
          {mismatchDraft && (
            <div className="bg-ui-warning-bg border border-ui-warning/30 rounded-ui p-3 mb-3 text-ui-secondary text-ui-warning">
              <p className="mb-2">
                This section changed on the computer since you started
                editing it here.
              </p>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={keepPhoneDraft}
                  className="rounded-ui bg-primary text-[var(--color-on-primary)] font-medium px-4 py-2 font-sans min-h-11 transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
                >
                  Keep my phone version
                </button>
                <button
                  type="button"
                  onClick={useComputerDraft}
                  className="rounded-ui border border-ui-border-strong bg-surface font-medium px-4 py-2 text-ui-text font-sans min-h-11 transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
                >
                  Use computer version
                </button>
              </div>
            </div>
          )}

          {error && (
            <div
              className="bg-ui-danger-bg border border-ui-danger/20 rounded-ui p-3 mb-3 text-ui-secondary text-ui-danger"
              role="alert"
            >
              <p className="mb-2">{error}</p>
              {onRetry && (
                <button
                  type="button"
                  onClick={onRetry}
                  disabled={retryBusy || donePending}
                  className="rounded-ui bg-primary text-[var(--color-on-primary)] font-medium px-4 py-2 font-sans min-h-11 transition duration-press active:scale-[0.98] disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
                >
                  {retryBusy ? "Trying again…" : "Try again"}
                </button>
              )}
            </div>
          )}

          {editable ? (
            <>
              {block.type === "quickFacts" && <QuickFactsForm {...formProps} />}
              {block.type === "prosCons" && <ProsConsForm {...formProps} />}
              {block.type === "verdict" && <VerdictForm {...formProps} />}
              {block.type === "callout" && <CalloutForm {...formProps} />}
              {block.type === "quote" && <QuoteForm {...formProps} />}
              {block.type === "image" && <ImageForm {...formProps} />}
              {block.type === "gallery" && <GalleryForm {...formProps} />}
              {block.type === "body" && <BodyForm {...formProps} />}
              {busy && (
                <p className="text-ui-secondary text-ui-muted mt-3">
                  Photos still uploading — Done unlocks when they finish.
                </p>
              )}
            </>
          ) : (
            <p className="text-ui-secondary text-ui-muted">
              {block.type === "body"
                ? "Extra text section · Edit on computer"
                : "Unsupported section — edit on computer"}
            </p>
          )}

          {isPublished && editable && (
            <p className="text-ui-caption text-ui-subtle mt-6">
              Not live yet. Tap Save on the post.
            </p>
          )}

          <div className="mt-8 pt-4 border-t border-ui-border">
            <button
              type="button"
              onClick={() => {
                clearDraft(draftKey);
                finishClose("remove");
              }}
              className="font-sans text-ui-secondary font-medium text-ui-danger min-h-11 rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              Remove this section
            </button>
          </div>
    </Sheet>
  );
}
