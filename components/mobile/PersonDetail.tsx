"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowRight, ChevronDown, ChevronRight, Luggage, NotebookPen } from "lucide-react";
import { EmptyState } from "@/components/ui/EmptyState";
import NoteSheet from "./NoteSheet";
import { Icon } from "@/components/ui/Icon";
import { SectionHeader } from "@/components/ui/SectionHeader";
import type {
  PersonDetail,
  PersonNoteItem,
} from "@/lib/mobile-api/clients";
import { isPermanentOutboxRejection, outboxRetryDelayMs } from "@/lib/mobile-api/outbox";
import { BackLink } from "@/components/ui/BackLink";

/**
 * Client detail (phone): who they are, their trips, and notes.
 * General notes first; trip notes behind one collapsed row.
 * New notes go through a local outbox ("Saved on this phone")
 * like the portal notepad; edits/deletes need a connection.
 * Delete waits out a 6-second undo before committing — closing
 * the app early keeps the note (safe direction).
 */

interface QueuedNote {
  clientId: string;
  personId: number;
  content: string;
  portalId: number | null;
  idempotencyKey: string;
  createdAt: string;
}

const OUTBOX_KEY = "mct:person-notes-outbox:v1";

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

function fmtDate(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso.includes("T") ? iso : iso.replace(" ", "T") + "Z");
  if (isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-CA", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "America/Toronto",
  });
}

function fmtTripDates(start: string | null, end: string | null): string {
  if (!start && !end) return "";
  const s = fmtDate(start);
  const e = fmtDate(end);
  if (s && e) return `${s} – ${e}`;
  return s || e;
}

type DisplayNote = PersonNoteItem & { queued?: boolean; clientId?: string };

export default function PersonDetailScreen({
  detail,
  hideBack = false,
}: {
  detail: PersonDetail;
  /** Two-pane tablet mode embeds this beside the list — no back link. */
  hideBack?: boolean;
}) {
  const { person, trips } = detail;
  const [globalNotes, setGlobalNotes] = useState<DisplayNote[]>(detail.notes.global);
  const [byTrip, setByTrip] = useState(detail.notes.byTrip);
  const [tripNotesOpen, setTripNotesOpen] = useState(false);
  const [sheet, setSheet] = useState<
    | { mode: "new" }
    | { mode: "edit"; note: DisplayNote }
    | null
  >(null);
  const [toast, setToast] = useState<{ note: DisplayNote; group: "global" | number } | null>(
    null
  );
  const [error, setError] = useState<string | null>(null);
  const flushingRef = useRef(false);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryAttemptRef = useRef(0);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // One commit timer per pending delete, keyed by note id — deleting
  // a second note inside the undo window must not cancel the first
  // note's commit (pass4-jobs R4).
  const pendingDeletesRef = useRef(new Map<number, ReturnType<typeof setTimeout>>());

  const tripNoteCount = byTrip.reduce((n, g) => n + g.notes.length, 0);
  const sheetTrips = trips
    .filter((t) => t.portalId != null && t.portalExists)
    .map((t) => ({ portalId: t.portalId as number, label: t.tripTitle }));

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
          res = await fetch(`/api/m/people/${item.personId}/notes`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "Idempotency-Key": item.idempotencyKey,
            },
            body: JSON.stringify({
              content: item.content,
              portalId: item.portalId ?? undefined,
            }),
          });
        } catch {
          // Offline — keep this note queued and try the rest; one
          // unreachable note must not block the queue (pass4-jobs R5).
          continue;
        }
        const data = await res.json().catch(() => null);
        if (res.ok && data?.note) {
          items = loadOutbox().filter((i) => i.clientId !== item.clientId);
          saveOutbox(items);
          if (item.personId === person.id) {
            const note = data.note as PersonNoteItem;
            if (note.portalId == null) {
              setGlobalNotes((prev) =>
                prev.some((n) => n.id === note.id)
                  ? prev
                  : [note, ...prev.filter((n) => n.clientId !== item.clientId)]
              );
            } else {
              setByTrip((prev) =>
                prev.map((g) =>
                  g.portalId === note.portalId
                    ? {
                        ...g,
                        notes: g.notes.some((n) => n.id === note.id)
                          ? g.notes
                          : [note, ...g.notes],
                      }
                    : g
                )
              );
            }
          }
        } else if (isPermanentOutboxRejection(res.status)) {
          // 422: the server rejected the note itself — it will
          // never accept this one, so drop the queued copy and
          // say so. Every other failure (401 expired session,
          // 409, 429, 5xx) keeps the note queued below.
          items = loadOutbox().filter((i) => i.clientId !== item.clientId);
          saveOutbox(items);
          if (item.personId === person.id) {
            setGlobalNotes((prev) => prev.filter((n) => n.clientId !== item.clientId));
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
  }, [person.id]);

  // Leaving the screen cancels pending commits — the notes survive
  // (same safe direction as closing the app inside the window).
  useEffect(() => {
    const pending = pendingDeletesRef.current;
    return () => {
      if (toastTimer.current) clearTimeout(toastTimer.current);
      for (const t of pending.values()) clearTimeout(t);
      pending.clear();
    };
  }, []);

  // Show queued notes from this phone, then try to flush.
  useEffect(() => {
    const queued = loadOutbox().filter((i) => i.personId === person.id);
    if (queued.length > 0) {
      setGlobalNotes((prev) => [
        ...queued
          .filter((i) => i.portalId == null)
          .map((i) => ({
            id: -1,
            content: i.content,
            portalId: null,
            createdAt: i.createdAt,
            updatedAt: null,
            queued: true,
            clientId: i.clientId,
          })),
        ...prev,
      ]);
    }
    flushOutbox();
    const onOnline = () => {
      retryAttemptRef.current = 0;
      flushOutbox();
    };
    window.addEventListener("online", onOnline);
    return () => {
      window.removeEventListener("online", onOnline);
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
    };
  }, [person.id, flushOutbox]);

  async function submitNew(content: string, portalId: number | null): Promise<boolean> {
    const item: QueuedNote = {
      clientId: crypto.randomUUID(),
      personId: person.id,
      content,
      portalId,
      idempotencyKey: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
    };
    saveOutbox([...loadOutbox(), item]);
    if (portalId == null) {
      setGlobalNotes((prev) => [
        {
          id: -1,
          content,
          portalId: null,
          createdAt: item.createdAt,
          updatedAt: null,
          queued: true,
          clientId: item.clientId,
        },
        ...prev,
      ]);
    }
    await flushOutbox();
    return true;
  }

  async function submitEdit(
    note: DisplayNote,
    content: string
  ): Promise<boolean> {
    try {
      const res = await fetch(`/api/m/people/${person.id}/notes/${note.id}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({ content }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.note) return false;
      const updated = data.note as PersonNoteItem;
      if (updated.portalId == null) {
        setGlobalNotes((prev) => prev.map((n) => (n.id === updated.id ? updated : n)));
      } else {
        setByTrip((prev) =>
          prev.map((g) =>
            g.portalId === updated.portalId
              ? { ...g, notes: g.notes.map((n) => (n.id === updated.id ? updated : n)) }
              : g
          )
        );
      }
      return true;
    } catch {
      return false;
    }
  }

  function removeQueuedNote(note: DisplayNote) {
    // The note never reached the server — dropping the local
    // copy is the whole removal (pass4-jobs R5 escape hatch).
    if (!note.clientId) return;
    saveOutbox(loadOutbox().filter((i) => i.clientId !== note.clientId));
    setGlobalNotes((prev) => prev.filter((n) => n.clientId !== note.clientId));
  }

  function removeFromView(note: DisplayNote, group: "global" | number) {
    if (group === "global") {
      setGlobalNotes((prev) => prev.filter((n) => n.id !== note.id || n.clientId !== note.clientId));
    } else {
      setByTrip((prev) =>
        prev.map((g) =>
          g.portalId === group ? { ...g, notes: g.notes.filter((n) => n.id !== note.id) } : g
        )
      );
    }
  }

  function restoreToView(note: DisplayNote, group: "global" | number) {
    if (group === "global") {
      setGlobalNotes((prev) => [note, ...prev]);
    } else {
      setByTrip((prev) =>
        prev.map((g) => (g.portalId === group ? { ...g, notes: [note, ...g.notes] } : g))
      );
    }
  }

  function deleteNote(note: DisplayNote, group: "global" | number) {
    removeFromView(note, group);
    // A re-delete of the same note (restored, then deleted again)
    // replaces its own timer only.
    const existing = pendingDeletesRef.current.get(note.id);
    if (existing) clearTimeout(existing);
    // Commit after the undo window. If the app closes first, the
    // note survives — the safe direction.
    const timer = setTimeout(async () => {
      pendingDeletesRef.current.delete(note.id);
      // If the toast still targets this note, its undo window is over.
      setToast((t) => (t && t.note.id === note.id ? null : t));
      try {
        const res = await fetch(`/api/m/people/${person.id}/notes/${note.id}`, {
          method: "DELETE",
          headers: { "Idempotency-Key": crypto.randomUUID() },
        });
        if (!res.ok) {
          restoreToView(note, group);
          setError("Couldn't delete that note. It's back in the list.");
        }
      } catch {
        restoreToView(note, group);
        setError("Couldn't delete that note. It's back in the list.");
      }
    }, 6000);
    pendingDeletesRef.current.set(note.id, timer);
    // The toast always targets the most recent delete; earlier
    // pending deletes keep their own timers and still commit.
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast({ note, group });
    toastTimer.current = setTimeout(() => setToast(null), 6000);
  }

  function undoDelete() {
    if (!toast) return;
    const timer = pendingDeletesRef.current.get(toast.note.id);
    if (timer) {
      clearTimeout(timer);
      pendingDeletesRef.current.delete(toast.note.id);
    }
    if (toastTimer.current) clearTimeout(toastTimer.current);
    restoreToView(toast.note, toast.group);
    setToast(null);
  }

  function noteCard(note: DisplayNote, group: "global" | number) {
    return (
      <div
        key={note.clientId ?? note.id}
        className="bg-surface border border-ui-border rounded-ui-lg p-3 shadow-card"
      >
        <p className="font-sans text-ui-secondary text-ui-text whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{note.content}</p>
        <div className="flex items-center justify-between mt-2">
          <span className="text-ui-caption text-ui-muted">
            {note.queued ? "Saved on this phone" : fmtDate(note.createdAt)}
          </span>
          {note.queued ? (
            <button
              type="button"
              onClick={() => removeQueuedNote(note)}
              className="font-sans text-ui-secondary font-medium text-ui-danger min-h-11 inline-flex items-center rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              Remove
            </button>
          ) : (
            <span className="flex gap-3">
              <button
                type="button"
                onClick={() => setSheet({ mode: "edit", note })}
                className="font-sans text-ui-secondary font-medium text-[var(--color-primary-text)] min-h-11 inline-flex items-center rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                Edit
              </button>
              <button
                type="button"
                onClick={() => deleteNote(note, group)}
                className="font-sans text-ui-secondary font-medium text-ui-danger min-h-11 inline-flex items-center rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                Delete
              </button>
            </span>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div>
        {!hideBack && <BackLink href="/m/people?tab=clients">Clients</BackLink>}
        <h1 className="font-sans text-ui-title font-semibold text-ui-text mt-1">{person.name}</h1>
        <a
          href={`mailto:${person.email}`}
          className="font-sans text-ui-secondary text-[var(--color-primary-text)] font-medium break-all min-h-11 inline-flex items-center rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          {person.email}
        </a>
        {person.inquiryId != null && (
          <p className="mt-1">
            <Link
              href={`/m/inquiries/${person.inquiryId}`}
              className="font-sans text-ui-secondary font-medium text-[var(--color-primary-text)] min-h-11 inline-flex items-center gap-1 rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              From their inquiry <Icon icon={ArrowRight} size={16} />
            </Link>
          </p>
        )}
      </div>

      {error && <p className="text-ui-secondary text-ui-danger">{error}</p>}

      <div>
        <SectionHeader className="mb-2">Trips</SectionHeader>
        {trips.length === 0 ? (
          <EmptyState
            size="sm"
            icon={Luggage}
            tone="amber"
            title="No trips yet"
            body="Trips this person joins will show up here."
          />
        ) : (
          <div className="space-y-3">
            {trips.map((trip) =>
              trip.portalExists && trip.portalId != null ? (
                <Link
                  key={trip.id}
                  href={`/m/portals/${trip.portalId}`}
                  className="flex items-center gap-3 bg-surface border border-ui-border rounded-ui-lg p-3 shadow-card transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  <Icon icon={Luggage} size={20} className="text-[var(--color-primary-text)] shrink-0" />
                  <span className="min-w-0">
                  <p className="font-sans font-medium text-ui-text">{trip.tripTitle}</p>
                  <p className="text-ui-secondary text-ui-muted">
                    {trip.destination || ""}
                    {trip.destination && (trip.tripStartDate || trip.tripEndDate)
                      ? " · "
                      : ""}
                    {fmtTripDates(trip.tripStartDate, trip.tripEndDate)}
                  </p>
                  </span>
                </Link>
              ) : (
                <div
                  key={trip.id}
                  className="bg-surface border border-ui-border rounded-ui-lg p-3 shadow-card"
                >
                  <p className="font-medium text-ui-text">{trip.tripTitle}</p>
                  <p className="text-ui-secondary text-ui-muted">Trip removed</p>
                </div>
              )
            )}
          </div>
        )}
      </div>

      <div>
        <SectionHeader
          className="mb-2"
          trailing={
            <button
              type="button"
              onClick={() => setSheet({ mode: "new" })}
              className="font-sans text-ui-secondary font-medium text-[var(--color-primary-text)] min-h-11 inline-flex items-center rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              + Add a note
            </button>
          }
        >
          Notes
        </SectionHeader>

        {globalNotes.length === 0 && tripNoteCount === 0 ? (
          <EmptyState
            size="sm"
            icon={NotebookPen}
            title="Nothing here yet"
            body="Add what you'll want to remember next time."
          />
        ) : (
          <div className="space-y-3">
            {globalNotes.map((n) => noteCard(n, "global"))}

            {tripNoteCount > 0 && (
              <div>
                <button
                  type="button"
                  onClick={() => setTripNotesOpen((v) => !v)}
                  className="w-full flex items-center justify-between rounded-ui border border-ui-border bg-surface px-3 py-2 font-sans text-ui-secondary font-medium text-ui-text shadow-card min-h-11 transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  aria-expanded={tripNotesOpen}
                >
                  <span>Trip notes ({tripNoteCount})</span>
                  <Icon icon={tripNotesOpen ? ChevronDown : ChevronRight} size={18} className="text-ui-subtle" />
                </button>
                {tripNotesOpen && (
                  <div className="space-y-4 mt-3">
                    {byTrip.map((g) => (
                      <div key={g.portalId}>
                        <p className="font-sans text-ui-secondary font-medium text-ui-text mb-2">
                          {g.portalName ?? "Trip removed"}
                        </p>
                        <div className="space-y-3">
                          {g.notes.map((n) => noteCard(n, g.portalId))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {sheet && (
        <NoteSheet
          personId={person.id}
          noteId={sheet.mode === "edit" ? sheet.note.id : null}
          initialContent={sheet.mode === "edit" ? sheet.note.content : ""}
          initialPortalId={sheet.mode === "edit" ? sheet.note.portalId : null}
          trips={sheetTrips}
          onClose={() => setSheet(null)}
          onSubmit={async (content, portalId) => {
            if (sheet.mode === "edit") return submitEdit(sheet.note, content);
            return submitNew(content, portalId);
          }}
        />
      )}

      {toast && (
        <div className="fixed bottom-24 inset-x-0 z-50 flex justify-center px-4">
          <div className="flex items-center gap-3 rounded-full bg-ui-text text-white font-sans text-ui-secondary px-4 py-2 shadow-raise">
            <span>Note deleted</span>
            <button
              type="button"
              onClick={undoDelete}
              className="font-semibold text-amber-300 min-h-11 inline-flex items-center rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              Undo
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
