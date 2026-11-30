"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import NoteSheet from "./NoteSheet";
import type {
  PersonDetail,
  PersonNoteItem,
} from "@/lib/mobile-api/clients";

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

export default function PersonDetailScreen({ detail }: { detail: PersonDetail }) {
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
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingDeleteRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const tripNoteCount = byTrip.reduce((n, g) => n + g.notes.length, 0);
  const sheetTrips = trips
    .filter((t) => t.portalId != null && t.portalExists)
    .map((t) => ({ portalId: t.portalId as number, label: t.tripTitle }));

  const flushOutbox = useCallback(async () => {
    if (flushingRef.current) return;
    flushingRef.current = true;
    try {
      let items = loadOutbox();
      for (const item of [...items]) {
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
          break; // offline — keep the rest queued
        }
        const data = await res.json().catch(() => null);
        if (res.ok && data?.note) {
          items = items.filter((i) => i.clientId !== item.clientId);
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
        } else if (res.status >= 400 && res.status < 500) {
          // Server refused it for good — drop the queued copy.
          items = items.filter((i) => i.clientId !== item.clientId);
          saveOutbox(items);
          if (item.personId === person.id) {
            setGlobalNotes((prev) => prev.filter((n) => n.clientId !== item.clientId));
          }
        } else {
          break;
        }
      }
    } finally {
      flushingRef.current = false;
    }
  }, [person.id]);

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
    const onOnline = () => flushOutbox();
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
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
    if (toastTimer.current) clearTimeout(toastTimer.current);
    if (pendingDeleteRef.current) clearTimeout(pendingDeleteRef.current);
    setToast({ note, group });
    toastTimer.current = setTimeout(() => setToast(null), 6000);
    // Commit after the undo window. If the app closes first, the
    // note survives — the safe direction.
    pendingDeleteRef.current = setTimeout(async () => {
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
  }

  function undoDelete() {
    if (!toast) return;
    if (toastTimer.current) clearTimeout(toastTimer.current);
    if (pendingDeleteRef.current) clearTimeout(pendingDeleteRef.current);
    restoreToView(toast.note, toast.group);
    setToast(null);
  }

  function noteCard(note: DisplayNote, group: "global" | number) {
    return (
      <div
        key={note.clientId ?? note.id}
        className="bg-white border border-gray-200 rounded-lg p-3 shadow-sm"
      >
        <p className="text-sm text-gray-800 whitespace-pre-wrap">{note.content}</p>
        <div className="flex items-center justify-between mt-2">
          <span className="text-xs text-gray-500">
            {note.queued ? "Saved on this phone" : fmtDate(note.createdAt)}
          </span>
          {!note.queued && (
            <span className="flex gap-3">
              <button
                type="button"
                onClick={() => setSheet({ mode: "edit", note })}
                className="text-sm font-medium text-primary"
              >
                Edit
              </button>
              <button
                type="button"
                onClick={() => deleteNote(note, group)}
                className="text-sm font-medium text-red-600"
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
        <Link href="/m/people?tab=clients" className="text-sm font-medium text-primary">
          ← Clients
        </Link>
        <h1 className="text-xl font-semibold text-gray-900 mt-1">{person.name}</h1>
        <a
          href={`mailto:${person.email}`}
          className="text-sm text-primary font-medium break-all"
        >
          {person.email}
        </a>
        {person.inquiryId != null && (
          <p className="mt-1">
            <Link
              href={`/m/inquiries/${person.inquiryId}`}
              className="text-sm font-medium text-primary"
            >
              From their inquiry →
            </Link>
          </p>
        )}
      </div>

      {error && <p className="text-sm text-red-700">{error}</p>}

      <div>
        <h2 className="font-semibold text-gray-900 mb-2">Trips</h2>
        {trips.length === 0 ? (
          <p className="text-sm text-gray-500">
            No trips yet. Trips this person joins will show up here.
          </p>
        ) : (
          <div className="space-y-3">
            {trips.map((trip) =>
              trip.portalExists && trip.portalId != null ? (
                <Link
                  key={trip.id}
                  href={`/m/portals/${trip.portalId}`}
                  className="block bg-white border border-gray-200 rounded-lg p-3 shadow-sm"
                >
                  <p className="font-medium text-gray-900">{trip.tripTitle}</p>
                  <p className="text-sm text-gray-600">
                    {trip.destination || ""}
                    {trip.destination && (trip.tripStartDate || trip.tripEndDate)
                      ? " · "
                      : ""}
                    {fmtTripDates(trip.tripStartDate, trip.tripEndDate)}
                  </p>
                </Link>
              ) : (
                <div
                  key={trip.id}
                  className="bg-white border border-gray-200 rounded-lg p-3 shadow-sm"
                >
                  <p className="font-medium text-gray-900">{trip.tripTitle}</p>
                  <p className="text-sm text-gray-500">Trip removed</p>
                </div>
              )
            )}
          </div>
        )}
      </div>

      <div>
        <div className="flex items-center justify-between mb-2">
          <h2 className="font-semibold text-gray-900">Notes</h2>
          <button
            type="button"
            onClick={() => setSheet({ mode: "new" })}
            className="text-sm font-medium text-primary"
          >
            + Add a note
          </button>
        </div>

        {globalNotes.length === 0 && tripNoteCount === 0 ? (
          <p className="text-sm text-gray-500">
            Nothing here yet. Add what you&apos;ll want to remember next time.
          </p>
        ) : (
          <div className="space-y-3">
            {globalNotes.map((n) => noteCard(n, "global"))}

            {tripNoteCount > 0 && (
              <div>
                <button
                  type="button"
                  onClick={() => setTripNotesOpen((v) => !v)}
                  className="w-full flex items-center justify-between rounded-lg border border-gray-200 bg-white px-3 py-2.5 text-sm font-medium text-gray-800"
                  aria-expanded={tripNotesOpen}
                >
                  <span>Trip notes ({tripNoteCount})</span>
                  <span aria-hidden="true">{tripNotesOpen ? "▾" : "▸"}</span>
                </button>
                {tripNotesOpen && (
                  <div className="space-y-4 mt-3">
                    {byTrip.map((g) => (
                      <div key={g.portalId}>
                        <p className="text-sm font-medium text-gray-700 mb-2">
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
          <div className="flex items-center gap-3 rounded-full bg-gray-900 text-white text-sm px-4 py-2.5 shadow-lg">
            <span>Note deleted</span>
            <button
              type="button"
              onClick={undoDelete}
              className="font-semibold text-amber-300"
            >
              Undo
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
