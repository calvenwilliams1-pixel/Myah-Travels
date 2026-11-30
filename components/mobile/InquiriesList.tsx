"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";

/**
 * Inquiries list (People hub, Inquiries segment). Newest first,
 * status chips, search. Rows carry no email/phone — the detail
 * screen has those. "Mark contacted" appears on new rows only.
 */

interface InquiryItem {
  id: number;
  fullName: string;
  destination: string | null;
  status: string;
  createdAt: string | null;
  hasAttachments: boolean;
}

interface ListResponse {
  items: InquiryItem[];
  nextCursor: string | null;
  counts: { new: number; contacted: number; booked: number; archived: number };
}

const STATUSES = [
  { key: "all", label: "All" },
  { key: "new", label: "New" },
  { key: "contacted", label: "Contacted" },
  { key: "booked", label: "Booked" },
  { key: "archived", label: "Archived" },
] as const;

export function statusPillClass(status: string): string {
  switch (status) {
    case "new":
      return "bg-blue-100 text-blue-800";
    case "contacted":
      return "bg-amber-100 text-amber-800";
    case "booked":
      return "bg-green-100 text-green-800";
    default:
      return "bg-gray-100 text-gray-600";
  }
}

export function statusLabel(status: string): string {
  switch (status) {
    case "new":
      return "New";
    case "contacted":
      return "Contacted";
    case "booked":
      return "Booked";
    case "archived":
      return "Archived";
    default:
      return status;
  }
}

function fmtDate(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso.includes("T") ? iso : iso.replace(" ", "T") + "Z");
  if (isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-CA", {
    month: "short",
    day: "numeric",
    timeZone: "America/Toronto",
  });
}

export default function InquiriesList() {
  const [status, setStatus] = useState<string>("all");
  const [items, setItems] = useState<InquiryItem[]>([]);
  const [counts, setCounts] = useState<ListResponse["counts"]>({
    new: 0,
    contacted: 0,
    booked: 0,
    archived: 0,
  });
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ inquiryId: number } | null>(null);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const requestSeq = useRef(0);
  const total = counts.new + counts.contacted + counts.booked + counts.archived;

  const load = useCallback(
    async (opts: { append?: boolean; cursor?: string | null } = {}) => {
      const seq = ++requestSeq.current;
      setLoading(true);
      setError(null);
      try {
        const url = new URL("/api/m/inquiries", window.location.origin);
        if (status !== "all") url.searchParams.set("status", status);
        if (q.trim()) url.searchParams.set("q", q.trim());
        if (opts.cursor) url.searchParams.set("cursor", opts.cursor);
        const res = await fetch(url.toString());
        const data = (await res.json().catch(() => null)) as ListResponse | null;
        if (seq !== requestSeq.current) return;
        if (!res.ok || !data) {
          setError("Couldn't load inquiries. Try again.");
          return;
        }
        setCounts(data.counts);
        setNextCursor(data.nextCursor);
        setItems((prev) => (opts.append ? [...prev, ...data.items] : data.items));
      } catch {
        if (seq === requestSeq.current) {
          setError("Couldn't reach the server. Check your connection and try again.");
        }
      } finally {
        if (seq === requestSeq.current) setLoading(false);
      }
    },
    [status, q]
  );

  useEffect(() => {
    load();
  }, [load]);

  function onSearchChange(value: string) {
    setQ(value);
    if (searchTimer.current) clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(() => load(), 250);
  }

  async function patchStatus(id: number, next: string): Promise<boolean> {
    try {
      const res = await fetch(`/api/m/inquiries/${id}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({ status: next }),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  async function markContacted(item: InquiryItem) {
    const ok = await patchStatus(item.id, "contacted");
    if (!ok) {
      setError("Couldn't update that. Try again.");
      return;
    }
    setItems((prev) =>
      status === "new"
        ? prev.filter((i) => i.id !== item.id)
        : prev.map((i) => (i.id === item.id ? { ...i, status: "contacted" } : i))
    );
    setCounts((c) => ({ ...c, new: Math.max(0, c.new - 1), contacted: c.contacted + 1 }));
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast({ inquiryId: item.id });
    toastTimer.current = setTimeout(() => setToast(null), 6000);
  }

  async function undoMarkContacted() {
    if (!toast) return;
    const id = toast.inquiryId;
    setToast(null);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    const ok = await patchStatus(id, "new");
    if (ok) load();
  }

  return (
    <div>
      <div className="flex gap-2 overflow-x-auto pb-1 -mx-3 px-3">
        {STATUSES.map((s) => {
          const active = status === s.key;
          const count =
            s.key === "all" ? total : counts[s.key as keyof ListResponse["counts"]];
          return (
            <button
              key={s.key}
              type="button"
              onClick={() => setStatus(s.key)}
              className={`whitespace-nowrap rounded-full px-3 py-1.5 text-sm font-medium border ${
                active
                  ? "bg-primary text-white border-primary"
                  : "bg-white text-gray-700 border-gray-300"
              }`}
            >
              {s.label}
              {count > 0 ? ` · ${count}` : ""}
            </button>
          );
        })}
      </div>

      <input
        type="search"
        value={q}
        onChange={(e) => onSearchChange(e.target.value)}
        placeholder="Search name, email or destination"
        className="mt-3 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
        aria-label="Search inquiries"
      />

      {error && <p className="text-sm text-red-700 mt-3">{error}</p>}

      {loading && items.length === 0 ? (
        <p className="text-sm text-gray-500 mt-4">Loading…</p>
      ) : items.length === 0 ? (
        <div className="mt-4">
          {total === 0 && !q.trim() ? (
            <p className="text-sm text-gray-500">
              No inquiries yet. When someone fills in the contact form,
              they&apos;ll appear here — and you&apos;ll get an email too.
            </p>
          ) : (
            <>
              <p className="text-sm text-gray-500">
                {q.trim()
                  ? "Nothing matches that search."
                  : `No ${statusLabel(status)} inquiries.`}
              </p>
              {(status !== "all" || q.trim()) && (
                <button
                  type="button"
                  onClick={() => {
                    setStatus("all");
                    setQ("");
                  }}
                  className="mt-2 rounded-full border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-700"
                >
                  Show all
                </button>
              )}
            </>
          )}
        </div>
      ) : (
        <div className="space-y-3 mt-3">
          {items.map((item) => (
            <div
              key={item.id}
              className="bg-white border border-gray-200 rounded-lg p-3 shadow-sm"
            >
              <Link href={`/m/inquiries/${item.id}`} className="block">
                <div className="flex items-start justify-between gap-2">
                  <p className="font-medium text-gray-900 truncate">{item.fullName}</p>
                  <span
                    className={`text-xs px-2 py-0.5 rounded whitespace-nowrap ${statusPillClass(item.status)}`}
                  >
                    {statusLabel(item.status)}
                  </span>
                </div>
                <p className="text-sm text-gray-600 mt-0.5">
                  {item.destination || "No destination yet"}
                  {item.createdAt ? ` · ${fmtDate(item.createdAt)}` : ""}
                  {item.hasAttachments ? " · 📎" : ""}
                </p>
              </Link>
              {item.status === "new" && (
                <button
                  type="button"
                  onClick={() => markContacted(item)}
                  className="mt-2 rounded-lg border border-gray-300 text-sm font-medium px-3 py-1.5 text-gray-700"
                >
                  Mark contacted
                </button>
              )}
            </div>
          ))}
          {nextCursor && (
            <button
              type="button"
              disabled={loading}
              onClick={() => load({ append: true, cursor: nextCursor })}
              className="w-full rounded-lg border border-gray-300 bg-white py-2.5 text-sm font-medium text-gray-700 disabled:opacity-50"
            >
              {loading ? "Loading…" : "Show more"}
            </button>
          )}
        </div>
      )}

      {toast && (
        <div className="fixed bottom-24 inset-x-0 z-50 flex justify-center px-4">
          <div className="flex items-center gap-3 rounded-full bg-gray-900 text-white text-sm px-4 py-2.5 shadow-lg">
            <span>Marked as Contacted</span>
            <button
              type="button"
              onClick={undoMarkContacted}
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
