"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import DocumentViewer from "@/components/portal/DocumentViewer";
import { statusLabel, statusPillClass } from "./InquiriesList";
import type { InquiryDetail } from "@/lib/mobile-api/clients";

/**
 * Inquiry detail (phone). Contact actions first (call/email), trip
 * details, attachments, status via pill → sheet, notes editable
 * until the inquiry becomes a client — then read-only with a link
 * to Client notes.
 */

const STATUS_ROWS = [
  { key: "new", label: "New", hint: "Needs first reply" },
  { key: "contacted", label: "Contacted", hint: "Replied, waiting on client" },
  { key: "booked", label: "Booked", hint: "Trip confirmed" },
  { key: "archived", label: "Archived", hint: "Closed or not moving forward" },
] as const;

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

function fmtSize(size: number | null): string {
  if (size == null) return "";
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${Math.round(size / 1024)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function isImageMime(mime: string): boolean {
  return mime.startsWith("image/");
}

export default function InquiryDetailScreen({ detail }: { detail: InquiryDetail }) {
  const router = useRouter();
  const { inquiry, attachments, person, consent, possibleDuplicates } = detail;
  const [status, setStatus] = useState(inquiry.status);
  const [updatedAt, setUpdatedAt] = useState(inquiry.updatedAt);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<string | null>(null);
  const [toast, setToast] = useState<{ prev: string; next: string } | null>(null);
  const [notesDraft, setNotesDraft] = useState(inquiry.notes ?? "");
  const [notesSaved, setNotesSaved] = useState(false);
  const [showReturnChip, setShowReturnChip] = useState(false);
  const contactedViaRef = useRef(false);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // After tapping call/email on a new inquiry, coming back to the
  // app offers "Mark as contacted?" — never changes anything alone.
  useEffect(() => {
    function onVisible() {
      if (document.visibilityState === "visible" && contactedViaRef.current) {
        contactedViaRef.current = false;
        setShowReturnChip(true);
      }
    }
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);

  async function patch(body: Record<string, unknown>): Promise<{ ok: boolean; data: any; status: number }> {
    const res = await fetch(`/api/m/inquiries/${inquiry.id}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": crypto.randomUUID(),
      },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => null);
    return { ok: res.ok, data, status: res.status };
  }

  async function changeStatus(next: string) {
    if (next === status) {
      setSheetOpen(false);
      return;
    }
    setBusy(true);
    setError(null);
    setConflict(null);
    const prev = status;
    try {
      const { ok, data, status: code } = await patch({
        status: next,
        expectedUpdatedAt: updatedAt,
      });
      if (ok) {
        setStatus(next);
        setUpdatedAt(data?.inquiry?.updatedAt ?? updatedAt);
        setSheetOpen(false);
        setShowReturnChip(false);
        if (toastTimer.current) clearTimeout(toastTimer.current);
        setToast({ prev, next });
        toastTimer.current = setTimeout(() => setToast(null), 6000);
      } else if (code === 409) {
        setSheetOpen(false);
        setConflict(
          data?.error?.message ??
            "This inquiry changed somewhere else. Refresh to see the latest."
        );
      } else {
        setError(data?.error?.message ?? "Couldn't update that. Try again.");
      }
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function undoStatus() {
    if (!toast) return;
    const prev = toast.prev;
    setToast(null);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    const { ok, data } = await patch({ status: prev, expectedUpdatedAt: updatedAt });
    if (ok) {
      setStatus(prev);
      setUpdatedAt(data?.inquiry?.updatedAt ?? updatedAt);
    } else {
      router.refresh();
    }
  }

  async function saveNotes() {
    setBusy(true);
    setError(null);
    setConflict(null);
    setNotesSaved(false);
    try {
      const { ok, data, status: code } = await patch({
        notes: notesDraft,
        expectedUpdatedAt: updatedAt,
      });
      if (ok) {
        setUpdatedAt(data?.inquiry?.updatedAt ?? updatedAt);
        setNotesSaved(true);
      } else if (code === 409) {
        setConflict(
          data?.error?.message ??
            "This inquiry changed somewhere else. Refresh to see the latest."
        );
      } else {
        setError(data?.error?.message ?? "Couldn't save those notes. Try again.");
      }
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  const notesDirty = notesDraft !== (inquiry.notes ?? "");

  return (
    <div className="space-y-4">
      <div>
        <Link href="/m/people?tab=inquiries" className="text-sm font-medium text-primary">
          ← Inquiries
        </Link>
        <div className="flex items-start justify-between gap-2 mt-1">
          <h1 className="text-xl font-semibold text-gray-900">{inquiry.fullName}</h1>
          <button
            type="button"
            onClick={() => setSheetOpen(true)}
            className={`text-xs px-2.5 py-1 rounded-full font-medium whitespace-nowrap ${statusPillClass(status)}`}
            aria-label={`Status: ${statusLabel(status)}. Tap to change.`}
          >
            {statusLabel(status)} ▾
          </button>
        </div>
        {inquiry.createdAt && (
          <p className="text-sm text-gray-500">Received {fmtDate(inquiry.createdAt)}</p>
        )}
      </div>

      {conflict && (
        <div className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2">
          <p className="text-sm text-amber-900">{conflict}</p>
          <button
            type="button"
            onClick={() => router.refresh()}
            className="mt-1.5 text-sm font-medium text-primary"
          >
            Refresh
          </button>
        </div>
      )}
      {error && <p className="text-sm text-red-700">{error}</p>}

      {showReturnChip && status === "new" && (
        <div className="flex items-center justify-between gap-2 rounded-lg bg-blue-50 border border-blue-200 px-3 py-2">
          <p className="text-sm text-blue-900">Mark as contacted?</p>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => changeStatus("contacted")}
              className="rounded-lg bg-primary text-white text-sm font-medium px-3 py-1.5 disabled:opacity-50"
            >
              Mark contacted
            </button>
            <button
              type="button"
              onClick={() => setShowReturnChip(false)}
              className="rounded-lg border border-gray-300 bg-white text-sm font-medium px-3 py-1.5 text-gray-700"
            >
              Not now
            </button>
          </div>
        </div>
      )}

      {person && (
        <Link
          href={`/m/people/${person.id}`}
          className="block bg-white border border-gray-200 rounded-lg p-3 shadow-sm"
        >
          <p className="font-medium text-gray-900">This is a client now</p>
          <p className="text-sm text-primary mt-0.5">Client notes →</p>
        </Link>
      )}

      <div className="bg-white border border-gray-200 rounded-lg p-3 shadow-sm">
        <h2 className="font-semibold text-gray-900 mb-2">Contact</h2>
        <div className="space-y-2 text-sm">
          {inquiry.email && (
            <p>
              <a
                href={`mailto:${inquiry.email}`}
                onClick={() => {
                  contactedViaRef.current = true;
                }}
                className="text-primary font-medium break-all"
              >
                {inquiry.email}
              </a>
            </p>
          )}
          {inquiry.phone && (
            <p>
              <a
                href={`tel:${inquiry.phone.replace(/[^+\d]/g, "")}`}
                onClick={() => {
                  contactedViaRef.current = true;
                }}
                className="text-primary font-medium"
              >
                {inquiry.phone}
              </a>
            </p>
          )}
          {inquiry.howFound && (
            <p className="text-gray-700">
              <span className="text-gray-500">Found you via:</span> {inquiry.howFound}
            </p>
          )}
          {inquiry.bestTimeToContact && (
            <p className="text-gray-700">
              <span className="text-gray-500">Best time:</span> {inquiry.bestTimeToContact}
            </p>
          )}
          <p className="text-gray-500">
            {consent.given
              ? `Agreed to be contacted${consent.at ? ` · ${fmtDate(consent.at)}` : ""}.`
              : "Hasn't agreed to be contacted."}
          </p>
        </div>
      </div>

      <div className="bg-white border border-gray-200 rounded-lg p-3 shadow-sm">
        <h2 className="font-semibold text-gray-900 mb-2">Trip details</h2>
        <div className="space-y-1.5 text-sm text-gray-700">
          <p>
            <span className="text-gray-500">Destination:</span>{" "}
            {inquiry.destination || "—"}
          </p>
          <p>
            <span className="text-gray-500">Length:</span>{" "}
            {inquiry.tripDurationDays ? `${inquiry.tripDurationDays} days` : "—"}
          </p>
          <p>
            <span className="text-gray-500">Leaving:</span> {inquiry.departureMonthYear || "—"}
          </p>
          <p>
            <span className="text-gray-500">Back:</span> {inquiry.returnMonthYear || "—"}
          </p>
        </div>
        {inquiry.customStatement && (
          <div className="mt-3">
            <p className="text-sm text-gray-500">In their words:</p>
            <p className="text-sm text-gray-800 mt-0.5 whitespace-pre-wrap">
              {inquiry.customStatement}
            </p>
          </div>
        )}
      </div>

      {attachments.length > 0 && (
        <div className="bg-white border border-gray-200 rounded-lg p-3 shadow-sm">
          <h2 className="font-semibold text-gray-900 mb-2">
            Attachments ({attachments.length})
          </h2>
          <div className="space-y-2">
            {attachments.map((att) =>
              isImageMime(att.mime) ? (
                <div key={att.id} className="flex items-center justify-between gap-2">
                  <span className="text-sm text-gray-800 truncate">
                    📎 {att.filename}
                    {att.size != null ? (
                      <span className="text-gray-500"> · {fmtSize(att.size)}</span>
                    ) : null}
                  </span>
                  <DocumentViewer
                    title={att.filename}
                    url={att.url}
                    kind="image"
                    triggerLabel="View"
                  />
                </div>
              ) : (
                <a
                  key={att.id}
                  href={`${att.url}?download=1`}
                  className="flex items-center justify-between gap-2 text-sm"
                >
                  <span className="text-gray-800 truncate">
                    📎 {att.filename}
                    {att.size != null ? (
                      <span className="text-gray-500"> · {fmtSize(att.size)}</span>
                    ) : null}
                  </span>
                  <span className="text-primary font-medium whitespace-nowrap">Download</span>
                </a>
              )
            )}
          </div>
          <p className="text-xs text-gray-500 mt-2">
            Sent by the client. Only you can see this.
          </p>
        </div>
      )}

      {possibleDuplicates.length > 0 && (
        <div className="rounded-lg bg-gray-50 border border-gray-200 px-3 py-2">
          <p className="text-sm text-gray-700">
            Same email or phone as {possibleDuplicates.length} other{" "}
            {possibleDuplicates.length === 1 ? "inquiry" : "inquiries"}.
          </p>
          <div className="mt-1 space-y-0.5">
            {possibleDuplicates.map((d) => (
              <p key={d.id} className="text-sm">
                <Link href={`/m/inquiries/${d.id}`} className="text-primary font-medium">
                  View {d.fullName}
                </Link>
                <span className="text-gray-500">
                  {" "}
                  · {statusLabel(d.status)}
                  {d.createdAt ? ` · ${fmtDate(d.createdAt)}` : ""}
                </span>
              </p>
            ))}
          </div>
        </div>
      )}

      <div className="bg-white border border-gray-200 rounded-lg p-3 shadow-sm">
        <h2 className="font-semibold text-gray-900 mb-2">
          {person ? "Notes from when this was an inquiry" : "Notes"}
        </h2>
        {person ? (
          <>
            {inquiry.notes ? (
              <p className="text-sm text-gray-800 whitespace-pre-wrap">{inquiry.notes}</p>
            ) : (
              <p className="text-sm text-gray-500">No notes from back then.</p>
            )}
            <Link
              href={`/m/people/${person.id}`}
              className="inline-block mt-2 text-sm font-medium text-primary"
            >
              Client notes →
            </Link>
          </>
        ) : (
          <>
            <textarea
              value={notesDraft}
              onChange={(e) => {
                setNotesDraft(e.target.value);
                setNotesSaved(false);
              }}
              rows={4}
              placeholder="Anything to remember about this inquiry…"
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
              aria-label="Inquiry notes"
            />
            <div className="flex items-center gap-3 mt-2">
              <button
                type="button"
                disabled={busy || !notesDirty}
                onClick={saveNotes}
                className="rounded-lg bg-primary text-white text-sm font-medium px-4 py-2 disabled:opacity-50"
              >
                {busy ? "Saving…" : "Save notes"}
              </button>
              {notesSaved && <span className="text-sm text-green-700">Saved.</span>}
            </div>
          </>
        )}
      </div>

      {sheetOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/40"
          role="dialog"
          aria-modal="true"
          aria-label="Change status"
        >
          <div className="w-full max-w-2xl rounded-t-2xl bg-white p-4 pb-6 shadow-xl">
            <div className="flex items-center justify-between mb-3">
              <h2 className="font-semibold text-gray-900">Status</h2>
              <button
                type="button"
                onClick={() => setSheetOpen(false)}
                className="text-gray-500 text-xl leading-none px-2"
                aria-label="Cancel"
              >
                ×
              </button>
            </div>
            <div className="space-y-2">
              {STATUS_ROWS.map((row) => (
                <button
                  key={row.key}
                  type="button"
                  disabled={busy}
                  onClick={() => changeStatus(row.key)}
                  className={`w-full text-left rounded-lg border px-3 py-2.5 disabled:opacity-50 ${
                    status === row.key
                      ? "border-primary bg-blue-50"
                      : "border-gray-200 bg-white"
                  }`}
                >
                  <span className="flex items-center justify-between">
                    <span className="font-medium text-gray-900">{row.label}</span>
                    {status === row.key && <span className="text-primary">✓</span>}
                  </span>
                  <span className="block text-sm text-gray-500">{row.hint}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div className="fixed bottom-24 inset-x-0 z-50 flex justify-center px-4">
          <div className="flex items-center gap-3 rounded-full bg-gray-900 text-white text-sm px-4 py-2.5 shadow-lg">
            <span>Marked as {statusLabel(toast.next)}</span>
            <button
              type="button"
              onClick={undoStatus}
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
