"use client";

import React, { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { IconButton } from "@/components/ui/IconButton";

/**
 * One-note editor sheet (client notes). The text is drafted to this
 * phone as she types (localStorage `mct:note:<personId>:<id|new>`)
 * so backgrounding the app loses nothing; closing with unsaved
 * changes asks first. Saving itself is the parent's job (outbox).
 */

export interface NoteSheetTrip {
  portalId: number;
  label: string;
}

export default function NoteSheet({
  personId,
  noteId,
  initialContent,
  initialPortalId,
  trips,
  onClose,
  onSubmit,
}: {
  personId: number;
  noteId: number | null;
  initialContent: string;
  initialPortalId: number | null;
  trips: NoteSheetTrip[];
  onClose: () => void;
  onSubmit: (content: string, portalId: number | null) => Promise<boolean>;
}) {
  const draftKey = `mct:note:${personId}:${noteId ?? "new"}`;
  const [content, setContent] = useState(initialContent);
  const [portalId, setPortalId] = useState<number | null>(initialPortalId);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [draftRestored, setDraftRestored] = useState(false);
  const draftTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Restore an unsaved draft from this phone, if one is waiting.
  useEffect(() => {
    try {
      const saved = localStorage.getItem(draftKey);
      if (saved && saved !== initialContent) {
        setContent(saved);
        setDraftRestored(true);
      }
    } catch {
      // storage blocked — start from the saved note
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function onChange(value: string) {
    setContent(value);
    if (draftTimer.current) clearTimeout(draftTimer.current);
    draftTimer.current = setTimeout(() => {
      try {
        if (value.trim()) localStorage.setItem(draftKey, value);
        else localStorage.removeItem(draftKey);
      } catch {
        // storage full/blocked — the sheet still holds the text
      }
    }, 300);
  }

  const dirty = content !== initialContent || portalId !== initialPortalId;

  function requestClose() {
    if (dirty && content.trim()) {
      setConfirmDiscard(true);
    } else {
      try {
        localStorage.removeItem(draftKey);
      } catch {}
      onClose();
    }
  }

  async function save() {
    if (!content.trim()) {
      setError("Write something first.");
      return;
    }
    setSaving(true);
    setError(null);
    const ok = await onSubmit(content.trim(), portalId);
    setSaving(false);
    if (ok) {
      try {
        localStorage.removeItem(draftKey);
      } catch {}
      onClose();
    } else {
      setError("Couldn't save. Your words are kept on this phone — try again.");
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40"
      role="dialog"
      aria-modal="true"
      aria-label={noteId ? "Edit note" : "Add a note"}
    >
      <div className="w-full max-w-2xl rounded-t-2xl bg-surface p-4 pb-6 shadow-sheet">
        <div className="flex justify-center -mt-1 mb-1" aria-hidden="true">
          <span className="h-1 w-9 rounded-full bg-ui-border-strong" />
        </div>
        <div className="flex items-center justify-between mb-3">
          <h2 className="font-sans text-[15px] font-semibold leading-5 text-ui-text">
            {noteId ? "Edit note" : "Add a note"}
          </h2>
          <IconButton icon={X} label="Cancel" onClick={requestClose} className="-mr-2" />
        </div>

        {confirmDiscard ? (
          <div className="rounded-ui bg-warning/10 border border-warning/30 px-3 py-3">
            <p className="text-sm text-amber-900 mb-3">
              This note hasn&apos;t been saved yet. Throw it away?
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setConfirmDiscard(false)}
                className="rounded-ui bg-primary text-[var(--color-on-primary)] text-sm font-medium px-3 py-2 font-sans min-h-11 transition duration-100 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
              >
                Keep writing
              </button>
              <button
                type="button"
                onClick={() => {
                  try {
                    localStorage.removeItem(draftKey);
                  } catch {}
                  onClose();
                }}
                className="rounded-ui border border-ui-border-strong bg-surface text-sm font-medium px-3 py-2 text-ui-text font-sans min-h-11 transition duration-100 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
              >
                Throw away
              </button>
            </div>
          </div>
        ) : (
          <>
            {draftRestored && (
              <p className="text-xs text-ui-muted mb-2">
                Picked up where you left off on this phone.
              </p>
            )}
            <textarea
              value={content}
              onChange={(e) => onChange(e.target.value)}
              rows={5}
              placeholder="What will you want to remember?"
              className="w-full rounded-ui border border-ui-border-strong px-3 py-2 font-sans text-base text-ui-text bg-surface focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary"
              aria-label="Note text"
              autoFocus
            />
            {noteId === null && trips.length > 0 && (
              <label className="block mt-3 text-sm text-ui-text">
                About
                <select
                  value={portalId === null ? "" : String(portalId)}
                  onChange={(e) =>
                    setPortalId(e.target.value === "" ? null : Number(e.target.value))
                  }
                  className="mt-1 w-full rounded-ui border border-ui-border-strong px-3 py-2 font-sans text-base text-ui-text bg-surface focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary"
                >
                  <option value="">General</option>
                  {trips.map((t) => (
                    <option key={t.portalId} value={t.portalId}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {error && <p className="text-sm text-red-800 mt-2">{error}</p>}
            <div className="flex gap-2 mt-4">
              <button
                type="button"
                disabled={saving}
                onClick={save}
                className="rounded-ui bg-primary text-[var(--color-on-primary)] text-sm font-medium px-4 py-2 disabled:opacity-50 font-sans min-h-11 transition duration-100 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
              >
                {saving ? "Saving…" : "Save note"}
              </button>
              <button
                type="button"
                onClick={requestClose}
                className="rounded-ui border border-ui-border-strong text-sm font-medium px-4 py-2 text-ui-text font-sans min-h-11 transition duration-100 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
              >
                Cancel
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
