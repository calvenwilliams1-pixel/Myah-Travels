"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { INPUT_CLASSES } from "@/components/ui/Field";
import { SkeletonList } from "@/components/ui/Skeleton";
import { useDelayedLoading } from "@/lib/client/use-delayed-loading";
import { Inbox, Paperclip } from "lucide-react";
import { Chip } from "@/components/ui/Chip";
import { EmptyState } from "@/components/ui/EmptyState";
import { Icon } from "@/components/ui/Icon";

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
      return "bg-info/10 text-blue-800";
    case "contacted":
      return "bg-ui-warning-bg text-ui-warning";
    case "booked":
      return "bg-ui-success-bg text-ui-success";
    default:
      return "bg-black/[0.06] text-ui-muted";
  }
}

export function statusTone(status: string): "info" | "warning" | "success" | "neutral" {
  switch (status) {
    case "new":
      return "info";
    case "contacted":
      return "warning";
    case "booked":
      return "success";
    default:
      return "neutral";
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
  const showSkeleton = useDelayedLoading(loading);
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
              className={`whitespace-nowrap rounded-full px-4 min-h-11 font-sans text-ui-secondary font-medium border transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                active
                  ? "bg-primary text-[var(--color-on-primary)] border-primary"
                  : "bg-surface text-ui-text border-ui-border-strong"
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
        className={`${INPUT_CLASSES} mt-3`}
        aria-label="Search inquiries"
      />

      {error && <p className="text-ui-secondary text-ui-danger mt-3">{error}</p>}

      {loading && items.length === 0 ? (
        showSkeleton ? (
          <div className="mt-4">
            <SkeletonList />
          </div>
        ) : null
      ) : items.length === 0 ? (
        <div className="mt-4">
          {total === 0 && !q.trim() ? (
            <EmptyState
              icon={Inbox}
              title="No inquiries yet. When someone fills in the contact form, they'll appear here — and you'll get an email too."
            />
          ) : (
            <>
              <p className="font-sans text-ui-secondary text-ui-muted">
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
                  className="mt-2 rounded-full border border-ui-border-strong bg-surface px-4 text-ui-secondary font-medium text-ui-text font-sans min-h-11 transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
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
              className="bg-surface border border-ui-border rounded-ui-lg p-3 shadow-card"
            >
              <Link href={`/m/inquiries/${item.id}`} className="block rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
                <div className="flex items-start justify-between gap-2">
                  <p className="font-sans font-medium text-ui-text truncate">{item.fullName}</p>
                  <Chip tone={statusTone(item.status)} dot className="shrink-0">
                    {statusLabel(item.status)}
                  </Chip>
                </div>
                <p className="font-sans text-ui-secondary text-ui-muted mt-1 flex items-center gap-1">
                  <span>
                    {item.destination || "No destination yet"}
                    {item.createdAt ? ` · ${fmtDate(item.createdAt)}` : ""}
                  </span>
                  {item.hasAttachments && (
                    <Icon icon={Paperclip} size={14} className="shrink-0" />
                  )}
                </p>
              </Link>
              {item.status === "new" && (
                <button
                  type="button"
                  onClick={() => markContacted(item)}
                  className="mt-2 rounded-ui border border-ui-border-strong bg-surface text-ui-secondary font-medium px-3 py-2 text-ui-text font-sans min-h-11 transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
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
              className="w-full rounded-ui border border-ui-border-strong bg-surface py-2 text-ui-secondary font-medium text-ui-text disabled:opacity-50 font-sans min-h-11 transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
            >
              {loading ? "Loading…" : "Show more"}
            </button>
          )}
        </div>
      )}

      {toast && (
        <div className="fixed bottom-24 inset-x-0 z-50 flex justify-center px-4">
          <div className="flex items-center gap-3 rounded-full bg-ui-text text-white font-sans text-ui-secondary px-4 py-2 shadow-raise">
            <span>Marked as Contacted</span>
            <button
              type="button"
              onClick={undoMarkContacted}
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
