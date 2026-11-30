"use client";

import React, { useEffect, useRef, useState } from "react";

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
      <div className="w-full max-w-2xl rounded-t-2xl bg-white p-4 pb-6 shadow-xl">
        <div className="flex items-center justify-between mb-3">
          <h2 className="font-semibold text-gray-900">
            {noteId ? "Edit note" : "Add a note"}
          </h2>
          <button
            type="button"
            onClick={requestClose}
            className="text-gray-500 text-xl leading-none px-2"
            aria-label="Cancel"
          >
            ×
          </button>
        </div>

        {confirmDiscard ? (
          <div className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-3">
            <p className="text-sm text-amber-900 mb-3">
              This note hasn&apos;t been saved yet. Throw it away?
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setConfirmDiscard(false)}
                className="rounded-lg bg-primary text-white text-sm font-medium px-3 py-2"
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
                className="rounded-lg border border-gray-300 bg-white text-sm font-medium px-3 py-2 text-gray-700"
              >
                Throw away
              </button>
            </div>
          </div>
        ) : (
          <>
            {draftRestored && (
              <p className="text-xs text-gray-500 mb-2">
                Picked up where you left off on this phone.
              </p>
            )}
            <textarea
              value={content}
              onChange={(e) => onChange(e.target.value)}
              rows={5}
              placeholder="What will you want to remember?"
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
              aria-label="Note text"
              autoFocus
            />
            {noteId === null && trips.length > 0 && (
              <label className="block mt-3 text-sm text-gray-700">
                About
                <select
                  value={portalId === null ? "" : String(portalId)}
                  onChange={(e) =>
                    setPortalId(e.target.value === "" ? null : Number(e.target.value))
                  }
                  className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm bg-white"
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
            {error && <p className="text-sm text-red-700 mt-2">{error}</p>}
            <div className="flex gap-2 mt-4">
              <button
                type="button"
                disabled={saving}
                onClick={save}
                className="rounded-lg bg-primary text-white text-sm font-medium px-4 py-2 disabled:opacity-50"
              >
                {saving ? "Saving…" : "Save note"}
              </button>
              <button
                type="button"
                onClick={requestClose}
                className="rounded-lg border border-gray-300 text-sm font-medium px-4 py-2 text-gray-700"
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
