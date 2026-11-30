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
      <div className="bg-white w-full h-[92dvh] sm:h-auto sm:max-h-[92dvh] sm:max-w-[560px] rounded-t-2xl sm:rounded-2xl flex flex-col overflow-hidden">
        {/* Sticky top header — Done stays reachable above the keyboard. */}
        <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-gray-200 shrink-0">
          <button
            type="button"
            onClick={requestClose}
            className="text-sm font-medium text-gray-700 min-h-[44px] px-2"
          >
            Cancel
          </button>
          <p className="font-semibold text-sm truncate">Edit {label}</p>
          {editable ? (
            <button
              type="button"
              onClick={handleDone}
              disabled={busy}
              className="text-sm font-semibold text-primary min-h-[44px] px-2 disabled:opacity-50"
            >
              Done
            </button>
          ) : (
            <span className="min-w-[52px]" />
          )}
        </div>

        <div className="overflow-y-auto px-4 py-4 grow">
          {restoreNote && (
            <p className="text-sm text-gray-600 bg-gray-50 border border-gray-200 rounded-lg px-3 py-2.5 mb-3">
              Picked up where you left off.
            </p>
          )}
          {mismatchDraft && (
            <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 mb-3 text-sm text-amber-900">
              <p className="mb-2">
                This section changed on the computer since you started
                editing it here.
              </p>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={keepPhoneDraft}
                  className="rounded-lg bg-primary text-white font-medium px-4 py-2"
                >
                  Keep my phone version
                </button>
                <button
                  type="button"
                  onClick={useComputerDraft}
                  className="rounded-lg border border-gray-300 bg-white font-medium px-4 py-2 text-gray-700"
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
                <p className="text-sm text-gray-500 mt-3">
                  Photos still uploading — Done unlocks when they finish.
                </p>
              )}
            </>
          ) : (
            <p className="text-sm text-gray-600">
              {block.type === "body"
                ? "Extra text section · Edit on computer"
                : "Unsupported section — edit on computer"}
            </p>
          )}

          {isPublished && editable && (
            <p className="text-xs text-gray-400 mt-6">
              Not live yet. Tap Save on the post.
            </p>
          )}

          <div className="mt-8 pt-4 border-t border-gray-100">
            <button
              type="button"
              onClick={() => {
                clearDraft(draftKey);
                finishClose("remove");
              }}
              className="text-sm font-medium text-red-600 min-h-[44px]"
            >
              Remove this section
            </button>
          </div>
        </div>

        {confirmDiscard && (
          <div className="border-t border-gray-200 px-4 py-3 shrink-0 bg-white">
            <p className="text-sm font-medium mb-2">
              Discard changes to this section?
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setConfirmDiscard(false)}
                className="flex-1 rounded-lg bg-primary text-white font-medium py-3"
              >
                Keep editing
              </button>
              <button
                type="button"
                onClick={handleDiscard}
                className="flex-1 rounded-lg border border-gray-300 bg-white font-medium py-3 text-gray-700"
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
