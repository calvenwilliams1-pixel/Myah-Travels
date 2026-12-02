"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, Check, ChevronDown, Paperclip, X } from "lucide-react";
import DocumentViewer from "@/components/portal/DocumentViewer";
import { statusLabel, statusPillClass } from "./InquiriesList";
import { Icon } from "@/components/ui/Icon";
import { IconButton } from "@/components/ui/IconButton";
import { Sheet } from "@/components/ui/Sheet";
import { TEXTAREA_CLASSES } from "@/components/ui/Field";
import { SectionHeader } from "@/components/ui/SectionHeader";
import type { InquiryDetail } from "@/lib/mobile-api/clients";
import { BackLink } from "@/components/ui/BackLink";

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
  const startTripKeyRef = useRef<string | null>(null);
  const [startingTrip, setStartingTrip] = useState(false);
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

  async function startTrip() {
    if (startingTrip) return;
    setStartingTrip(true);
    setError(null);
    if (!startTripKeyRef.current) startTripKeyRef.current = crypto.randomUUID();
    try {
      const res = await fetch(`/api/m/inquiries/${inquiry.id}/start-trip`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": startTripKeyRef.current,
        },
        body: JSON.stringify({}),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.portalId) {
        router.push(`/m/portals/${data.portalId}`);
        return;
      }
      setError(data?.error?.message ?? "Couldn't start that trip. Try again.");
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setStartingTrip(false);
    }
  }

  return (
    <div className="space-y-4">
      <div>
        <BackLink href="/m/people?tab=inquiries">Inquiries</BackLink>
        <div className="flex items-start justify-between gap-2 mt-1">
          <h1 className="font-sans text-ui-title font-semibold text-ui-text">{inquiry.fullName}</h1>
          <button
            type="button"
            onClick={() => setSheetOpen(true)}
            className={`flex items-center gap-1 text-ui-caption px-3 min-h-11 rounded-full font-sans font-medium whitespace-nowrap transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${statusPillClass(status)}`}
            aria-label={`Status: ${statusLabel(status)}. Tap to change.`}
          >
            {statusLabel(status)}
            <Icon icon={ChevronDown} size={14} />
          </button>
        </div>
        {inquiry.createdAt && (
          <p className="text-ui-secondary text-ui-muted">Received {fmtDate(inquiry.createdAt)}</p>
        )}
      </div>

      {conflict && (
        <div className="rounded-ui bg-ui-warning-bg border border-ui-warning/30 px-3 py-2">
          <p className="text-ui-secondary text-ui-warning">{conflict}</p>
          <button
            type="button"
            onClick={() => router.refresh()}
            className="mt-2 font-sans text-ui-secondary font-medium text-[var(--color-primary-text)] min-h-11 inline-flex items-center rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            Refresh
          </button>
        </div>
      )}
      {error && <p className="text-ui-secondary text-ui-danger">{error}</p>}

      {showReturnChip && status === "new" && (
        <div className="flex items-center justify-between gap-2 rounded-ui bg-info/10 border border-info/20 px-3 py-2">
          <p className="text-ui-secondary text-blue-900">Mark as contacted?</p>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => changeStatus("contacted")}
              className="rounded-ui bg-primary text-[var(--color-on-primary)] text-ui-secondary font-medium px-3 py-2 disabled:opacity-50 font-sans min-h-11 transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
            >
              Mark contacted
            </button>
            <button
              type="button"
              onClick={() => setShowReturnChip(false)}
              className="rounded-ui border border-ui-border-strong bg-surface text-ui-secondary font-medium px-3 py-2 text-ui-text font-sans min-h-11 transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
            >
              Not now
            </button>
          </div>
        </div>
      )}

      {person && (
        <Link
          href={`/m/people/${person.id}`}
          className="block bg-surface border border-ui-border rounded-ui-lg p-3 shadow-card transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          <p className="font-sans font-medium text-ui-text">This is a client now</p>
          <p className="flex items-center gap-1 font-sans text-ui-secondary text-[var(--color-primary-text)] mt-1">Client notes <Icon icon={ArrowRight} size={16} /></p>
        </Link>
      )}

      <div className="bg-surface border border-ui-border rounded-ui-lg p-3 shadow-card">
        <SectionHeader className="mb-2">Contact</SectionHeader>
        <div className="space-y-2 text-ui-secondary">
          {inquiry.email && (
            <p>
              <a
                href={`mailto:${inquiry.email}`}
                onClick={() => {
                  contactedViaRef.current = true;
                }}
                className="font-sans text-[var(--color-primary-text)] font-medium break-all min-h-11 inline-flex items-center rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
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
                className="font-sans text-[var(--color-primary-text)] font-medium min-h-11 inline-flex items-center rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                {inquiry.phone}
              </a>
            </p>
          )}
          {inquiry.howFound && (
            <p className="text-ui-text">
              <span className="text-ui-muted">Found you via:</span> {inquiry.howFound}
            </p>
          )}
          {inquiry.bestTimeToContact && (
            <p className="text-ui-text">
              <span className="text-ui-muted">Best time:</span> {inquiry.bestTimeToContact}
            </p>
          )}
          <p className="text-ui-muted">
            {consent.given
              ? `Agreed to be contacted${consent.at ? ` · ${fmtDate(consent.at)}` : ""}.`
              : "Hasn't agreed to be contacted."}
          </p>
        </div>
      </div>

      {status !== "booked" && status !== "archived" && (
        <button
          type="button"
          disabled={startingTrip}
          onClick={() => void startTrip()}
          className="w-full rounded-ui bg-primary text-[var(--color-on-primary)] font-sans text-ui-secondary font-medium px-3 min-h-11 transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 disabled:opacity-50"
        >
          {startingTrip ? "Starting…" : "Start a trip from this inquiry"}
        </button>
      )}

      <div className="bg-surface border border-ui-border rounded-ui-lg p-3 shadow-card">
        <SectionHeader className="mb-2">Trip details</SectionHeader>
        <div className="space-y-2 text-ui-secondary text-ui-text">
          <p>
            <span className="text-ui-muted">Destination:</span>{" "}
            {inquiry.destination || "—"}
          </p>
          <p>
            <span className="text-ui-muted">Length:</span>{" "}
            {inquiry.tripDurationDays ? `${inquiry.tripDurationDays} days` : "—"}
          </p>
          <p>
            <span className="text-ui-muted">Leaving:</span> {inquiry.departureMonthYear || "—"}
          </p>
          <p>
            <span className="text-ui-muted">Back:</span> {inquiry.returnMonthYear || "—"}
          </p>
        </div>
        {inquiry.customStatement && (
          <div className="mt-3">
            <p className="text-ui-secondary text-ui-muted">In their words:</p>
            <p className="text-ui-secondary text-ui-text mt-1 whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
              {inquiry.customStatement}
            </p>
          </div>
        )}
      </div>

      {attachments.length > 0 && (
        <div className="bg-surface border border-ui-border rounded-ui-lg p-3 shadow-card">
          <SectionHeader className="mb-2">Attachments ({attachments.length})</SectionHeader>
          <div className="space-y-2">
            {attachments.map((att) =>
              isImageMime(att.mime) ? (
                <div key={att.id} className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2 font-sans text-ui-secondary text-ui-text truncate">
                    <Icon icon={Paperclip} size={16} className="shrink-0 text-ui-subtle" />
                    {att.filename}
                    {att.size != null ? (
                      <span className="text-ui-muted"> · {fmtSize(att.size)}</span>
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
                  className="flex items-center justify-between gap-2 text-ui-secondary min-h-11 rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  <span className="flex items-center gap-2 font-sans text-ui-text truncate">
                    <Icon icon={Paperclip} size={16} className="shrink-0 text-ui-subtle" />
                    {att.filename}
                    {att.size != null ? (
                      <span className="text-ui-muted"> · {fmtSize(att.size)}</span>
                    ) : null}
                  </span>
                  <span className="font-sans text-[var(--color-primary-text)] font-medium whitespace-nowrap">Download</span>
                </a>
              )
            )}
          </div>
          <p className="text-ui-caption text-ui-muted mt-2">
            Sent by the client. Only you can see this.
          </p>
        </div>
      )}

      {possibleDuplicates.length > 0 && (
        <div className="rounded-ui bg-canvas border border-ui-border px-3 py-2">
          <p className="text-ui-secondary text-ui-text">
            Same email or phone as {possibleDuplicates.length} other{" "}
            {possibleDuplicates.length === 1 ? "inquiry" : "inquiries"}.
          </p>
          <div className="mt-1 space-y-1">
            {possibleDuplicates.map((d) => (
              <p key={d.id} className="text-ui-secondary">
                <Link href={`/m/inquiries/${d.id}`} className="font-sans text-[var(--color-primary-text)] font-medium min-h-11 inline-flex items-center rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
                  View {d.fullName}
                </Link>
                <span className="text-ui-muted">
                  {" "}
                  · {statusLabel(d.status)}
                  {d.createdAt ? ` · ${fmtDate(d.createdAt)}` : ""}
                </span>
              </p>
            ))}
          </div>
        </div>
      )}

      <div className="bg-surface border border-ui-border rounded-ui-lg p-3 shadow-card">
        <SectionHeader className="mb-2">
          {person ? "Notes from when this was an inquiry" : "Notes"}
        </SectionHeader>
        {person ? (
          <>
            {inquiry.notes ? (
              <p className="text-ui-secondary text-ui-text whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{inquiry.notes}</p>
            ) : (
              <p className="text-ui-secondary text-ui-muted">No notes from back then.</p>
            )}
            <Link
              href={`/m/people/${person.id}`}
              className="mt-2 font-sans text-ui-secondary font-medium text-[var(--color-primary-text)] min-h-11 inline-flex items-center gap-1 rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              Client notes <Icon icon={ArrowRight} size={16} />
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
              className={TEXTAREA_CLASSES}
              aria-label="Inquiry notes"
            />
            <div className="flex items-center gap-3 mt-2">
              <button
                type="button"
                disabled={busy || !notesDirty}
                onClick={saveNotes}
                className="rounded-ui bg-primary text-[var(--color-on-primary)] text-ui-secondary font-medium px-4 py-2 disabled:opacity-50 font-sans min-h-11 transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
              >
                {busy ? "Saving…" : "Save notes"}
              </button>
              {notesSaved && <span className="text-ui-secondary text-ui-success">Saved.</span>}
            </div>
          </>
        )}
      </div>

      {sheetOpen && (
        <Sheet
          title="Status"
          ariaLabel="Change status"
          trailing={
            <IconButton icon={X} label="Cancel" onClick={() => setSheetOpen(false)} className="-mr-2" />
          }
        >
            <div className="space-y-2">
              {STATUS_ROWS.map((row) => (
                <button
                  key={row.key}
                  type="button"
                  disabled={busy}
                  onClick={() => changeStatus(row.key)}
                  className={`w-full text-left rounded-ui border px-3 py-2 disabled:opacity-50 font-sans min-h-11 transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                    status === row.key
                      ? "border-primary bg-info/10"
                      : "border-ui-border bg-surface"
                  }`}
                >
                  <span className="flex items-center justify-between">
                    <span className="font-sans font-medium text-ui-text">{row.label}</span>
                    {status === row.key && <Icon icon={Check} size={18} className="text-[var(--color-primary-text)]" />}
                  </span>
                  <span className="block text-ui-secondary text-ui-muted">{row.hint}</span>
                </button>
              ))}
            </div>
        </Sheet>
      )}

      {toast && (
        <div className="fixed bottom-24 inset-x-0 z-50 flex justify-center px-4">
          <div className="flex items-center gap-3 rounded-full bg-ui-text text-white font-sans text-ui-secondary px-4 py-2 shadow-raise">
            <span>Marked as {statusLabel(toast.next)}</span>
            <button
              type="button"
              onClick={undoStatus}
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
