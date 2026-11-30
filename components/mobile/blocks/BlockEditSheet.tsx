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
import { SheetHeader } from "@/components/ui/SheetHeader";
import QuickFactsForm from "./QuickFactsForm";
import ProsConsForm from "./ProsConsForm";
import VerdictForm from "./VerdictForm";
import CalloutForm from "./CalloutForm";
import QuoteForm from "./QuoteForm";
import ImageForm from "./ImageForm";
import GalleryForm from "./GalleryForm";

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
}: BlockEditSheetProps) {
  const editable = isEditablePhoneBlockType(block.type);
  const [data, setData] = useState<Record<string, unknown>>(() =>
    cloneData(block.data)
  );
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [restoreNote, setRestoreNote] = useState(false);
  const [mismatchDraft, setMismatchDraft] = useState<BlockDraft | null>(null);
  const [busy, setBusy] = useState(false);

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

  function handleDone() {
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
    <div
      className="fixed inset-0 z-[70] bg-black/40 flex items-end sm:items-center sm:justify-center"
      role="dialog"
      aria-label={`Edit ${label}`}
    >
      <div className="bg-surface w-full h-[92dvh] sm:h-auto sm:max-h-[92dvh] sm:max-w-[560px] rounded-t-2xl sm:rounded-2xl shadow-sheet flex flex-col overflow-hidden">
        {/* Sticky top header — Done stays reachable above the keyboard. */}
        <SheetHeader
          className="shrink-0"
          title={`Edit ${label}`}
          leading={
            <button
              type="button"
              onClick={requestClose}
              className="font-sans text-sm font-medium text-ui-text min-h-[44px] px-2 rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              Cancel
            </button>
          }
          trailing={
            editable ? (
              <button
                type="button"
                onClick={handleDone}
                disabled={busy}
                className="font-sans text-sm font-semibold text-[var(--color-primary-text)] min-h-[44px] px-2 rounded-ui-sm disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                Done
              </button>
            ) : undefined
          }
        />

        <div className="overflow-y-auto px-4 py-4 grow">
          {restoreNote && (
            <p className="text-sm text-ui-muted bg-canvas border border-ui-border rounded-ui px-3 py-2.5 mb-3">
              Picked up where you left off.
            </p>
          )}
          {mismatchDraft && (
            <div className="bg-warning/10 border border-warning/30 rounded-ui p-3 mb-3 text-sm text-amber-900">
              <p className="mb-2">
                This section changed on the computer since you started
                editing it here.
              </p>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={keepPhoneDraft}
                  className="rounded-ui bg-primary text-[var(--color-on-primary)] font-medium px-4 py-2 font-sans min-h-11 transition duration-100 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
                >
                  Keep my phone version
                </button>
                <button
                  type="button"
                  onClick={useComputerDraft}
                  className="rounded-ui border border-ui-border-strong bg-surface font-medium px-4 py-2 text-ui-text font-sans min-h-11 transition duration-100 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
                >
                  Use computer version
                </button>
              </div>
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
              {busy && (
                <p className="text-sm text-ui-muted mt-3">
                  Photos still uploading — Done unlocks when they finish.
                </p>
              )}
            </>
          ) : (
            <p className="text-sm text-ui-muted">
              {block.type === "body"
                ? "Extra text section · Edit on computer"
                : "Unsupported section — edit on computer"}
            </p>
          )}

          {isPublished && editable && (
            <p className="text-xs text-ui-subtle mt-6">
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
              className="font-sans text-sm font-medium text-danger min-h-[44px] rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              Remove this section
            </button>
          </div>
        </div>

        {confirmDiscard && (
          <div className="border-t border-ui-border px-4 py-3 shrink-0 bg-surface">
            <p className="font-sans text-sm font-medium text-ui-text mb-2">
              Discard changes to this section?
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setConfirmDiscard(false)}
                className="flex-1 rounded-ui bg-primary text-[var(--color-on-primary)] font-medium py-3 font-sans min-h-11 transition duration-100 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
              >
                Keep editing
              </button>
              <button
                type="button"
                onClick={handleDiscard}
                className="flex-1 rounded-ui border border-ui-border-strong bg-surface font-medium py-3 text-ui-text font-sans min-h-11 transition duration-100 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
              >
                Discard
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
