"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { NotebookPen, Search, X } from "lucide-react";
import type { MobileNotepadEntry } from "@/lib/mobile-api/portals";
import { isPermanentOutboxRejection, outboxRetryDelayMs } from "@/lib/mobile-api/outbox";
import { Chip } from "@/components/ui/Chip";
import { EmptyState } from "@/components/ui/EmptyState";
import { Icon } from "@/components/ui/Icon";
import { IconButton } from "@/components/ui/IconButton";
import { INPUT_CLASSES, LABEL_CLASSES, TEXTAREA_CLASSES } from "@/components/ui/Field";
import { Sheet } from "@/components/ui/Sheet";
import { CTA_DANGER, CTA_PRIMARY } from "@/components/ui/cta-classes";
import { PrivacyPill } from "@/components/ui/PrivacyPill";

/**
 * Portal notes (phone). Quick-capture on top, tags opt-in, search
 * behind the magnifier. Creates go through a local outbox: the note
 * is written to this phone first ("Saved on this phone"), then
 * POSTed with its idempotency key; the local copy is dropped only
 * on a 2xx. Edits and deletes need a connection in v1.
 */

interface QueuedNote {
  clientId: string;
  portalId: number;
  content: string;
  tags: string | null;
  idempotencyKey: string;
  createdAt: string;
}

const OUTBOX_KEY = "mct:notepad-outbox:v1";

function loadOutbox(): QueuedNote[] {
  try {
    const raw = localStorage.getItem(OUTBOX_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveOutbox(items: QueuedNote[]) {
  try {
    localStorage.setItem(OUTBOX_KEY, JSON.stringify(items));
  } catch {
    // storage full/blocked — the in-memory list still shows the note
  }
}

function fmtWhen(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso.includes("T") ? iso : iso.replace(" ", "T") + "Z");
  if (isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-CA", {
    month: "short",
    day: "numeric",
    timeZone: "America/Toronto",
  });
}

export default function NotepadScreen({
  portalId,
  initialEntries,
  members,
  initialTags,
}: {
  portalId: number;
  initialEntries: MobileNotepadEntry[];
  members: { id: number; name: string }[];
  initialTags: string[];
}) {
  const [entries, setEntries] = useState<MobileNotepadEntry[]>(initialEntries);
  const [queued, setQueued] = useState<QueuedNote[]>([]);
  const [draft, setDraft] = useState("");
  const [showTags, setShowTags] = useState(false);
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [tagInput, setTagInput] = useState("");
  const [knownTags, setKnownTags] = useState<string[]>(initialTags);
  const [searchOpen, setSearchOpen] = useState(false);
  const [q, setQ] = useState("");
  const [searchResults, setSearchResults] = useState<MobileNotepadEntry[] | null>(null);
  const [editing, setEditing] = useState<MobileNotepadEntry | null>(null);
  const [editText, setEditText] = useState("");
  const [editTags, setEditTags] = useState("");
  const [editBusy, setEditBusy] = useState(false);
  const [toast, setToast] = useState<{ entryId: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const flushingRef = useRef(false);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryAttemptRef = useRef(0);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const draftTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const draftKey = `mct:notepad-draft:${portalId}`;

  const flushOutbox = useCallback(async () => {
    if (flushingRef.current) return;
    flushingRef.current = true;
    if (retryTimerRef.current) {
      clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    try {
      let items = loadOutbox();
      for (const item of [...items]) {
        // Removed from the outbox while this flush was running.
        if (!loadOutbox().some((i) => i.clientId === item.clientId)) continue;
        let res: Response;
        try {
          res = await fetch(`/api/m/portals/${item.portalId}/notepad`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "Idempotency-Key": item.idempotencyKey,
            },
            body: JSON.stringify({ content: item.content, tags: item.tags ?? undefined }),
          });
        } catch {
          // Offline — keep this note queued and try the rest; one
          // unreachable note must not block the queue (pass4-jobs R5).
          continue;
        }
        const data = await res.json().catch(() => null);
        if (res.ok && data?.entry) {
          items = loadOutbox().filter((i) => i.clientId !== item.clientId);
          saveOutbox(items);
          if (item.portalId === portalId) {
            setQueued((prev) => prev.filter((i) => i.clientId !== item.clientId));
            setEntries((prev) =>
              prev.some((e) => e.id === data.entry.id)
                ? prev
                : [data.entry as MobileNotepadEntry, ...prev]
            );
          }
        } else if (isPermanentOutboxRejection(res.status)) {
          // 422: the server rejected the note itself — it will
          // never accept this one, so drop it loudly. Every
          // other failure (401 expired session, 409 archived
          // portal, 429, 5xx) keeps the note queued below.
          items = loadOutbox().filter((i) => i.clientId !== item.clientId);
          saveOutbox(items);
          if (item.portalId === portalId) {
            setQueued((prev) => prev.filter((i) => i.clientId !== item.clientId));
            setError(data?.error?.message ?? "A note couldn't be saved.");
          }
        }
        // Any other failure keeps the note queued and the flush
        // moves on to the next note — a single bad note no longer
        // blocks everything behind it (pass4-jobs R5).
      }
    } finally {
      flushingRef.current = false;
      // Notes still queued: retry on a timer with backoff while
      // the app stays open; a drained queue resets the backoff.
      if (loadOutbox().length > 0) {
        const delay = outboxRetryDelayMs(retryAttemptRef.current);
        retryAttemptRef.current += 1;
        retryTimerRef.current = setTimeout(() => void flushOutbox(), delay);
      } else {
        retryAttemptRef.current = 0;
      }
    }
  }, [portalId]);

  // Mount: restore queued notes + draft, then try to sync.
  useEffect(() => {
    setQueued(loadOutbox().filter((i) => i.portalId === portalId));
    try {
      const saved = localStorage.getItem(draftKey);
      if (saved) setDraft(saved);
    } catch {
      // ignore
    }
    void flushOutbox();
    const onOnline = () => {
      retryAttemptRef.current = 0;
      void flushOutbox();
    };
    window.addEventListener("online", onOnline);
    return () => {
      window.removeEventListener("online", onOnline);
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [portalId]);

  function removeQueuedNote(clientId: string) {
    // The note never reached the server — dropping the local
    // copy is the whole removal (pass4-jobs R5 escape hatch).
    saveOutbox(loadOutbox().filter((i) => i.clientId !== clientId));
    setQueued((prev) => prev.filter((i) => i.clientId !== clientId));
  }

  function onDraftChange(value: string) {
    setDraft(value);
    if (draftTimer.current) clearTimeout(draftTimer.current);
    draftTimer.current = setTimeout(() => {
      try {
        if (value.trim()) localStorage.setItem(draftKey, value);
        else localStorage.removeItem(draftKey);
      } catch {
        // ignore
      }
    }, 300);
  }

  function toggleTag(tag: string) {
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]
    );
  }

  function addTagFromInput() {
    const tag = tagInput.trim().replace(/,+$/, "");
    if (!tag) return;
    if (!selectedTags.includes(tag)) setSelectedTags((prev) => [...prev, tag]);
    setTagInput("");
  }

  function saveNote() {
    const content = draft.trim();
    if (!content) return;
    const extra = tagInput.trim() ? [tagInput.trim()] : [];
    const allTags = [...selectedTags, ...extra.filter((t) => !selectedTags.includes(t))];
    const item: QueuedNote = {
      clientId: crypto.randomUUID(),
      portalId,
      content,
      tags: allTags.length > 0 ? allTags.join(", ") : null,
      idempotencyKey: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
    };
    const items = [...loadOutbox(), item];
    saveOutbox(items);
    setQueued((prev) => [item, ...prev]);
    setDraft("");
    setSelectedTags([]);
    setTagInput("");
    setShowTags(false);
    try {
      localStorage.removeItem(draftKey);
    } catch {
      // ignore
    }
    void flushOutbox();
  }

  function onSearchChange(value: string) {
    setQ(value);
    if (searchTimer.current) clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(async () => {
      const query = value.trim();
      if (!query) {
        setSearchResults(null);
        return;
      }
      try {
        const res = await fetch(
          `/api/m/portals/${portalId}/notepad?q=${encodeURIComponent(query)}`
        );
        const data = await res.json().catch(() => null);
        if (res.ok && Array.isArray(data?.entries)) {
          setSearchResults(data.entries);
        }
      } catch {
        // keep showing the full list offline
      }
    }, 300);
  }

  async function refetch() {
    try {
      const res = await fetch(`/api/m/portals/${portalId}/notepad`);
      const data = await res.json().catch(() => null);
      if (res.ok) {
        if (Array.isArray(data?.entries)) setEntries(data.entries);
        if (Array.isArray(data?.tags)) setKnownTags(data.tags);
      }
    } catch {
      // ignore
    }
  }

  function openEdit(entry: MobileNotepadEntry) {
    setEditing(entry);
    setEditText(entry.content);
    setEditTags(entry.tags ?? "");
    setError(null);
  }

  async function saveEdit() {
    if (!editing) return;
    setEditBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/m/portals/${portalId}/notepad/${editing.id}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({
          content: editText.trim(),
          tags: editTags.trim() || null,
          expectedUpdatedAt: editing.updatedAt ?? "",
        }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.entry) {
        setEntries((prev) =>
          prev.map((e) => (e.id === data.entry.id ? (data.entry as MobileNotepadEntry) : e))
        );
        setEditing(null);
        void refetch();
      } else if (res.status === 409) {
        setError("This note changed on another device. Close this and open it again.");
        void refetch();
      } else {
        setError(data?.error?.message ?? "Couldn't save. Try again.");
      }
    } catch {
      setError("Couldn't reach the server. Edits need a connection.");
    } finally {
      setEditBusy(false);
    }
  }

  async function deleteEntry(entry: MobileNotepadEntry) {
    setEditing(null);
    setEntries((prev) => prev.filter((e) => e.id !== entry.id));
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast({ entryId: entry.id });
    toastTimer.current = setTimeout(() => setToast(null), 6000);
    try {
      const res = await fetch(`/api/m/portals/${portalId}/notepad/${entry.id}`, {
        method: "DELETE",
        headers: { "Idempotency-Key": crypto.randomUUID() },
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        setError(data?.error?.message ?? "Couldn't delete. Try again.");
        void refetch();
      }
    } catch {
      setError("Couldn't reach the server. Deletes need a connection.");
      void refetch();
    }
  }

  async function undoDelete(entryId: number) {
    setToast(null);
    try {
      const res = await fetch(`/api/m/portals/${portalId}/notepad/${entryId}/restore`, {
        method: "POST",
        headers: { "Idempotency-Key": crypto.randomUUID() },
      });
      if (res.ok) void refetch();
      else setError("That note can no longer be brought back.");
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    }
  }

  const visibleEntries = searchResults ?? entries;

  return (
    <div>
      <PrivacyPill variant="private" />
      {/* Quick capture */}
      <div className="rounded-ui-lg bg-surface border border-ui-border p-3 mb-4 shadow-card">
        <textarea
          value={draft}
          onChange={(e) => onDraftChange(e.target.value)}
          placeholder="Jot it down — flight change, allergy, a place they loved…"
          rows={3}
          className={TEXTAREA_CLASSES}
        />
        {showTags ? (
          <div className="mt-2">
            <div className="flex flex-wrap gap-2 mb-2">
              {members.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => toggleTag(m.name)}
                  className={`rounded-full px-4 min-h-11 font-sans text-ui-secondary font-medium border transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                    selectedTags.includes(m.name)
                      ? "bg-primary text-[var(--color-on-primary)] border-primary"
                      : "bg-surface text-ui-text border-ui-border-strong"
                  }`}
                >
                  {m.name}
                </button>
              ))}
              {selectedTags
                .filter((t) => !members.some((m) => m.name === t))
                .map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => toggleTag(t)}
                    className="rounded-full px-4 min-h-11 font-sans text-ui-secondary font-medium border bg-primary text-[var(--color-on-primary)] border-primary transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  >
                    {t}
                  </button>
                ))}
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                value={tagInput}
                onChange={(e) => setTagInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === ",") {
                    e.preventDefault();
                    addTagFromInput();
                  }
                }}
                placeholder="Other tag…"
                list="notepad-tag-suggestions"
                className={`${INPUT_CLASSES} flex-1`}
              />
              <datalist id="notepad-tag-suggestions">
                {knownTags.map((t) => (
                  <option key={t} value={t} />
                ))}
              </datalist>
              <button
                type="button"
                onClick={addTagFromInput}
                className="rounded-ui border border-ui-border-strong bg-surface text-ui-secondary font-medium px-3 py-2 text-ui-text font-sans min-h-11 transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
              >
                Add
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setShowTags(true)}
            className="mt-2 font-sans text-ui-secondary text-[var(--color-primary-text)] font-medium min-h-11 inline-flex items-center rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            Tag someone
          </button>
        )}
        <button
          type="button"
          disabled={draft.trim() === ""}
          onClick={saveNote}
          className="w-full mt-3 rounded-ui bg-primary text-[var(--color-on-primary)] font-medium py-3 disabled:opacity-50 font-sans min-h-11 transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
        >
          Save Note
        </button>
      </div>

      {/* List header + search */}
      <div className="flex items-center justify-between mb-2">
        <h2 className="font-sans text-ui-row font-semibold text-ui-text">
          Notes ({entries.length + queued.length})
        </h2>
        <button
          type="button"
          onClick={() => {
            setSearchOpen((v) => !v);
            if (searchOpen) {
              setQ("");
              setSearchResults(null);
            }
          }}
          className="flex h-11 w-11 items-center justify-center rounded-full text-ui-muted transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          aria-label="Search notes"
        >
          <Icon icon={Search} size={20} />
        </button>
      </div>
      {searchOpen && (
        <input
          type="search"
          value={q}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder="Search notes…"
          className={`${INPUT_CLASSES} mb-3`}
        />
      )}

      {error && (
        <p className="rounded-ui bg-ui-danger-bg border border-ui-danger/20 text-ui-danger text-ui-secondary px-3 py-2 mb-3">
          {error}
        </p>
      )}

      {/* Queued (on this phone) notes */}
      {!searchResults &&
        queued.map((item) => (
          <div
            key={item.clientId}
            className="rounded-ui-lg bg-ui-warning-bg border border-ui-warning/30 p-3 mb-2"
          >
            <p className="text-ui-secondary text-ui-text whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{item.content}</p>
            <div className="flex items-center gap-2 mt-2">
              <Chip tone="warning" dot>
                Saved on this phone — will sync
              </Chip>
              {item.tags && <span className="text-ui-caption text-ui-muted break-words [overflow-wrap:anywhere]">{item.tags}</span>}
              <button
                type="button"
                onClick={() => removeQueuedNote(item.clientId)}
                className="ml-auto font-sans text-ui-secondary font-medium text-ui-danger min-h-11 inline-flex items-center rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                Remove
              </button>
            </div>
          </div>
        ))}

      {visibleEntries.length === 0 && queued.length === 0 && (
        <EmptyState
          icon={NotebookPen}
          title={searchResults ? "No notes match that search." : "No notes yet. Your first one goes above."}
        />
      )}

      {visibleEntries.map((entry) => (
        <button
          key={entry.id}
          type="button"
          onClick={() => openEdit(entry)}
          className="block w-full text-left rounded-ui-lg bg-surface border border-ui-border p-3 mb-2 shadow-card transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          <p className="text-ui-secondary text-ui-text whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{entry.content}</p>
          <div className="flex flex-wrap items-center gap-2 mt-2">
            <span className="text-ui-caption text-ui-subtle">{fmtWhen(entry.createdAt)}</span>
            {entry.personLinks.map((l) => (
              <Chip key={l.tag} tone={l.personId ? "brand" : "neutral"}>
                {l.tag}
              </Chip>
            ))}
          </div>
        </button>
      ))}

      {/* Edit sheet */}
      {editing && (
        <Sheet
          title="Edit note"
          trailing={
            <IconButton icon={X} label="Close" onClick={() => setEditing(null)} className="-mr-2" />
          }
          footer={
            <div className="space-y-2">
              <button
                type="button"
                disabled={editBusy || editText.trim() === ""}
                onClick={saveEdit}
                className={CTA_PRIMARY}
              >
                {editBusy ? "Saving…" : "Save changes"}
              </button>
              <button
                type="button"
                disabled={editBusy}
                onClick={() => void deleteEntry(editing)}
                className={CTA_DANGER}
              >
                Delete note
              </button>
            </div>
          }
        >
            <textarea
              value={editText}
              onChange={(e) => setEditText(e.target.value)}
              rows={4}
              className={`${TEXTAREA_CLASSES} mb-3`}
            />
            <label className={LABEL_CLASSES}>
              Tags (separate with commas)
            </label>
            <input
              type="text"
              value={editTags}
              onChange={(e) => setEditTags(e.target.value)}
              placeholder="e.g. Sarah, flights"
              list="notepad-tag-suggestions"
              className={`${INPUT_CLASSES} mb-4`}
            />
            {error && (
              <p className="rounded-ui bg-ui-danger-bg border border-ui-danger/20 text-ui-danger text-ui-secondary px-3 py-2 mb-3">
                {error}
              </p>
            )}
        </Sheet>
      )}

      {/* Undo toast */}
      {toast && (
        <div className="fixed bottom-24 inset-x-4 z-50 max-w-2xl mx-auto">
          <div className="rounded-ui-lg bg-ui-text text-white px-4 py-3 flex items-center justify-between shadow-raise font-sans">
            <span className="text-ui-secondary">Note deleted</span>
            <button
              type="button"
              onClick={() => void undoDelete(toast.entryId)}
              className="text-ui-secondary font-semibold text-white underline px-2 min-h-11 inline-flex items-center rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              Undo
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
