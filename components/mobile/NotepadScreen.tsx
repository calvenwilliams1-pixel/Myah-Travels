"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { NotebookPen, Search, X } from "lucide-react";
import type { MobileNotepadEntry } from "@/lib/mobile-api/portals";
import { Chip } from "@/components/ui/Chip";
import { EmptyState } from "@/components/ui/EmptyState";
import { Icon } from "@/components/ui/Icon";
import { IconButton } from "@/components/ui/IconButton";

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
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const draftTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const draftKey = `mct:notepad-draft:${portalId}`;

  const flushOutbox = useCallback(async () => {
    if (flushingRef.current) return;
    flushingRef.current = true;
    try {
      let items = loadOutbox();
      for (const item of [...items]) {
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
          break; // offline — keep the rest queued
        }
        const data = await res.json().catch(() => null);
        if (res.ok && data?.entry) {
          items = items.filter((i) => i.clientId !== item.clientId);
          saveOutbox(items);
          if (item.portalId === portalId) {
            setQueued((prev) => prev.filter((i) => i.clientId !== item.clientId));
            setEntries((prev) =>
              prev.some((e) => e.id === data.entry.id)
                ? prev
                : [data.entry as MobileNotepadEntry, ...prev]
            );
          }
        } else if (res.status >= 400 && res.status < 500) {
          // The server will never accept this one — drop it loudly.
          items = items.filter((i) => i.clientId !== item.clientId);
          saveOutbox(items);
          if (item.portalId === portalId) {
            setQueued((prev) => prev.filter((i) => i.clientId !== item.clientId));
            setError(data?.error?.message ?? "A note couldn't be saved.");
          }
        } else {
          break;
        }
      }
    } finally {
      flushingRef.current = false;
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
    const onOnline = () => void flushOutbox();
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [portalId]);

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
      {/* Quick capture */}
      <div className="rounded-ui-lg bg-surface border border-ui-border p-3 mb-4 shadow-card">
        <textarea
          value={draft}
          onChange={(e) => onDraftChange(e.target.value)}
          placeholder="Jot it down — flight change, allergy, a place they loved…"
          rows={3}
          className="w-full rounded-ui border border-ui-border-strong px-3 py-2.5 font-sans text-base text-ui-text bg-surface focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary text-base"
        />
        {showTags ? (
          <div className="mt-2">
            <div className="flex flex-wrap gap-2 mb-2">
              {members.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => toggleTag(m.name)}
                  className={`rounded-full px-3.5 min-h-11 font-sans text-sm font-medium border transition duration-100 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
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
                    className="rounded-full px-3.5 min-h-11 font-sans text-sm font-medium border bg-primary text-[var(--color-on-primary)] border-primary transition duration-100 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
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
                className="flex-1 rounded-ui border border-ui-border-strong px-3 py-2.5 font-sans text-base text-ui-text bg-surface focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary"
              />
              <datalist id="notepad-tag-suggestions">
                {knownTags.map((t) => (
                  <option key={t} value={t} />
                ))}
              </datalist>
              <button
                type="button"
                onClick={addTagFromInput}
                className="rounded-ui border border-ui-border-strong bg-surface text-sm font-medium px-3 py-2 text-ui-text font-sans min-h-11 transition duration-100 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
              >
                Add
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setShowTags(true)}
            className="mt-2 font-sans text-sm text-[var(--color-primary-text)] font-medium min-h-[44px] inline-flex items-center rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            Tag someone
          </button>
        )}
        <button
          type="button"
          disabled={draft.trim() === ""}
          onClick={saveNote}
          className="w-full mt-3 rounded-ui bg-primary text-[var(--color-on-primary)] font-medium py-3 disabled:opacity-50 font-sans min-h-11 transition duration-100 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
        >
          Save Note
        </button>
        <p className="text-xs text-ui-muted mt-2">
          Notes are private — clients never see them.
        </p>
      </div>

      {/* List header + search */}
      <div className="flex items-center justify-between mb-2">
        <h2 className="font-sans text-[15px] font-semibold leading-5 text-ui-text">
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
          className="flex h-11 w-11 items-center justify-center rounded-full text-ui-muted transition duration-100 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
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
          className="w-full rounded-ui border border-ui-border-strong px-3 py-2.5 font-sans text-base text-ui-text bg-surface focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary mb-3"
        />
      )}

      {error && (
        <p className="rounded-ui bg-danger/10 border border-danger/20 text-red-800 text-sm px-3 py-2 mb-3">
          {error}
        </p>
      )}

      {/* Queued (on this phone) notes */}
      {!searchResults &&
        queued.map((item) => (
          <div
            key={item.clientId}
            className="rounded-ui-lg bg-warning/10 border border-warning/30 p-3 mb-2"
          >
            <p className="text-sm text-ui-text whitespace-pre-wrap">{item.content}</p>
            <div className="flex items-center gap-2 mt-2">
              <Chip tone="warning" dot>
                Saved on this phone — will sync
              </Chip>
              {item.tags && <span className="text-xs text-ui-muted">{item.tags}</span>}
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
          className="block w-full text-left rounded-ui-lg bg-surface border border-ui-border p-3 mb-2 shadow-card transition duration-100 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          <p className="text-sm text-ui-text whitespace-pre-wrap">{entry.content}</p>
          <div className="flex flex-wrap items-center gap-2 mt-2">
            <span className="text-xs text-ui-subtle">{fmtWhen(entry.createdAt)}</span>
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
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/40"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-2xl max-h-[92vh] overflow-y-auto rounded-t-2xl bg-surface p-4 pb-6 shadow-sheet">
            <div className="flex justify-center -mt-1 mb-1" aria-hidden="true">
              <span className="h-1 w-9 rounded-full bg-ui-border-strong" />
            </div>
            <div className="flex items-center justify-between mb-3">
              <h2 className="font-sans text-[15px] font-semibold leading-5 text-ui-text">Edit note</h2>
              <IconButton icon={X} label="Close" onClick={() => setEditing(null)} className="-mr-2" />
            </div>
            <textarea
              value={editText}
              onChange={(e) => setEditText(e.target.value)}
              rows={4}
              className="w-full rounded-ui border border-ui-border-strong px-3 py-2.5 font-sans text-base text-ui-text bg-surface focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary text-base mb-3"
            />
            <label className="block font-sans text-sm font-medium text-ui-text mb-1">
              Tags (separate with commas)
            </label>
            <input
              type="text"
              value={editTags}
              onChange={(e) => setEditTags(e.target.value)}
              placeholder="e.g. Sarah, flights"
              list="notepad-tag-suggestions"
              className="w-full rounded-ui border border-ui-border-strong px-3 py-2.5 font-sans text-base text-ui-text bg-surface focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary mb-4"
            />
            {error && (
              <p className="rounded-ui bg-danger/10 border border-danger/20 text-red-800 text-sm px-3 py-2 mb-3">
                {error}
              </p>
            )}
            <button
              type="button"
              disabled={editBusy || editText.trim() === ""}
              onClick={saveEdit}
              className="w-full rounded-ui bg-primary text-[var(--color-on-primary)] font-medium py-3 disabled:opacity-50 font-sans min-h-11 transition duration-100 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 mb-2"
            >
              {editBusy ? "Saving…" : "Save changes"}
            </button>
            <button
              type="button"
              disabled={editBusy}
              onClick={() => void deleteEntry(editing)}
              className="w-full rounded-ui border border-danger/30 bg-surface text-danger font-medium py-3 disabled:opacity-50 font-sans min-h-11 transition duration-100 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
            >
              Delete note
            </button>
          </div>
        </div>
      )}

      {/* Undo toast */}
      {toast && (
        <div className="fixed bottom-24 inset-x-4 z-50 max-w-2xl mx-auto">
          <div className="rounded-ui-lg bg-ui-text text-white px-4 py-3 flex items-center justify-between shadow-raise font-sans">
            <span className="text-sm">Note deleted</span>
            <button
              type="button"
              onClick={() => void undoDelete(toast.entryId)}
              className="text-sm font-semibold text-white underline px-2 min-h-[44px] inline-flex items-center rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              Undo
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
