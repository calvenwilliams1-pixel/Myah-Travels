"use client";

import React, { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { Sheet } from "@/components/ui/Sheet";
import { IconButton } from "@/components/ui/IconButton";
import { INPUT_CLASSES, TEXTAREA_CLASSES } from "@/components/ui/Field";
import { CTA_PRIMARY } from "@/components/ui/cta-classes";
import { EmptyState } from "@/components/ui/EmptyState";
import { FileText } from "lucide-react";

interface Snippet {
  id: number;
  title: string;
  content: string;
  useCount: number;
}

/**
 * Saved instruction notes (parity fix slice D) — the desktop
 * SnippetPicker, phone-shaped. Tapping one appends it to the
 * note being edited, exactly like the desktop insert.
 */
export default function SnippetSheet({
  onClose,
  onInsert,
  zClass,
}: {
  onClose: () => void;
  onInsert: (content: string) => void;
  zClass?: string;
}) {
  const [snippets, setSnippets] = useState<Snippet[] | null>(null);
  const [showSave, setShowSave] = useState(false);
  const [saveTitle, setSaveTitle] = useState("");
  const [saveContent, setSaveContent] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const keyRef = useRef(crypto.randomUUID());

  async function load() {
    try {
      const res = await fetch("/api/m/snippets", { headers: { Accept: "application/json" } });
      const data = res.ok ? await res.json() : null;
      setSnippets(data?.snippets ?? []);
    } catch {
      setSnippets([]);
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function use(s: Snippet) {
    onInsert(s.content);
    void fetch(`/api/m/snippets/${s.id}/use`, { method: "POST" }).catch(() => {});
    onClose();
  }

  async function save() {
    if (!saveTitle.trim() || !saveContent.trim()) return;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/m/snippets", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": keyRef.current,
        },
        body: JSON.stringify({ title: saveTitle.trim(), content: saveContent.trim() }),
      });
      if (res.ok) {
        keyRef.current = crypto.randomUUID();
        setSaveTitle("");
        setSaveContent("");
        setShowSave(false);
        await load();
        return;
      }
      const data = await res.json().catch(() => null);
      setError(data?.error?.message ?? "Couldn't save it. Try again.");
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Sheet
      title="Saved notes"
      zClass={zClass}
      trailing={<IconButton icon={X} label="Cancel" onClick={onClose} className="-mr-2" />}
      footer={
        showSave ? (
          <button
            type="button"
            disabled={saving || !saveTitle.trim() || !saveContent.trim()}
            onClick={save}
            className={CTA_PRIMARY}
          >
            {saving ? "Saving…" : "Save note"}
          </button>
        ) : undefined
      }
    >
      {showSave ? (
        <div>
          <input
            type="text"
            value={saveTitle}
            onChange={(e) => setSaveTitle(e.target.value)}
            placeholder="Name — e.g. Meet in lobby"
            className={`${INPUT_CLASSES} mb-3`}
            maxLength={120}
          />
          <textarea
            value={saveContent}
            onChange={(e) => setSaveContent(e.target.value)}
            placeholder="The note text…"
            rows={4}
            className={`${TEXTAREA_CLASSES} mb-3`}
            maxLength={2000}
          />
          <button
            type="button"
            onClick={() => setShowSave(false)}
            className="font-sans text-ui-secondary font-medium text-[var(--color-primary-text)] min-h-11"
          >
            Back to saved notes
          </button>
          {error && (
            <p className="rounded-ui bg-ui-danger-bg border border-ui-danger/20 text-ui-danger text-ui-secondary px-3 py-2 mt-3">
              {error}
            </p>
          )}
        </div>
      ) : snippets === null ? (
        <p className="font-sans text-ui-secondary text-ui-muted">Loading…</p>
      ) : snippets.length === 0 ? (
        <div>
          <EmptyState icon={FileText} title="No saved notes yet." />
          <button
            type="button"
            onClick={() => setShowSave(true)}
            className="w-full font-sans text-ui-secondary font-medium text-[var(--color-primary-text)] min-h-11 mt-2"
          >
            Save your first note
          </button>
        </div>
      ) : (
        <div className="space-y-2">
          <p className="font-sans text-ui-secondary text-ui-muted mb-1">
            Tap one to add it to the note:
          </p>
          {snippets.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => use(s)}
              className="w-full text-left bg-surface border border-ui-border rounded-ui p-3 shadow-card transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <span className="block font-sans font-medium text-ui-text">{s.title}</span>
              <span className="block font-sans text-ui-caption text-ui-muted truncate">
                {s.content}
              </span>
            </button>
          ))}
          <button
            type="button"
            onClick={() => setShowSave(true)}
            className="w-full font-sans text-ui-secondary font-medium text-[var(--color-primary-text)] min-h-11"
          >
            + Save a new note
          </button>
        </div>
      )}
    </Sheet>
  );
}
