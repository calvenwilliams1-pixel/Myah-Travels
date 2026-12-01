"use client";

import React, { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { IconButton } from "@/components/ui/IconButton";
import { Field, SELECT_CLASSES, TEXTAREA_CLASSES } from "@/components/ui/Field";
import { Sheet } from "@/components/ui/Sheet";
import { CTA_PRIMARY, CTA_SECONDARY } from "@/components/ui/cta-classes";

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
    <Sheet
      title={noteId ? "Edit note" : "Add a note"}
      ariaLabel={noteId ? "Edit note" : "Add a note"}
      trailing={<IconButton icon={X} label="Cancel" onClick={requestClose} className="-mr-2" />}
      footer={
        !confirmDiscard ? (
          <div className="flex gap-2">
            <button
              type="button"
              disabled={saving}
              onClick={save}
              className={`${CTA_PRIMARY} flex-1`}
            >
              {saving ? "Saving…" : "Save note"}
            </button>
            <button
              type="button"
              onClick={requestClose}
              className={`${CTA_SECONDARY} flex-1`}
            >
              Cancel
            </button>
          </div>
        ) : undefined
      }
    >
        {confirmDiscard ? (
          <div className="rounded-ui bg-ui-warning-bg border border-ui-warning/30 px-3 py-3">
            <p className="text-ui-secondary text-ui-warning mb-3">
              This note hasn&apos;t been saved yet. Throw it away?
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setConfirmDiscard(false)}
                className="rounded-ui bg-primary text-[var(--color-on-primary)] text-ui-secondary font-medium px-3 py-2 font-sans min-h-11 transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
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
                className="rounded-ui border border-ui-border-strong bg-surface text-ui-secondary font-medium px-3 py-2 text-ui-text font-sans min-h-11 transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
              >
                Throw away
              </button>
            </div>
          </div>
        ) : (
          <>
            {draftRestored && (
              <p className="text-ui-caption text-ui-muted mb-2">
                Picked up where you left off on this phone.
              </p>
            )}
            <textarea
              value={content}
              onChange={(e) => onChange(e.target.value)}
              rows={5}
              placeholder="What will you want to remember?"
              className={TEXTAREA_CLASSES}
              aria-label="Note text"
              autoFocus
            />
            {noteId === null && trips.length > 0 && (
              <Field label="About" htmlFor="note-about" className="mt-4">
                <select
                  id="note-about"
                  value={portalId === null ? "" : String(portalId)}
                  onChange={(e) =>
                    setPortalId(e.target.value === "" ? null : Number(e.target.value))
                  }
                  className={SELECT_CLASSES}
                >
                  <option value="">General</option>
                  {trips.map((t) => (
                    <option key={t.portalId} value={t.portalId}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            {error && <p className="text-ui-secondary text-ui-danger mt-2">{error}</p>}
          </>
        )}
    </Sheet>
  );
}
