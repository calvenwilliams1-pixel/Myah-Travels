"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { Download, Users } from "lucide-react";
import { INPUT_CLASSES } from "@/components/ui/Field";
import { SkeletonList } from "@/components/ui/Skeleton";
import { useDelayedLoading } from "@/lib/client/use-delayed-loading";
import { ListGroup } from "@/components/ui/ListGroup";
import { ListRow } from "@/components/ui/ListRow";
import { EmptyState } from "@/components/ui/EmptyState";
import { useTwoPane } from "@/lib/client/use-two-pane";
import PersonDetailScreen from "./PersonDetail";
import type { PersonDetail } from "@/lib/mobile-api/clients";

/**
 * Clients list (People hub, Clients segment) — the client book:
 * people records that persist across trips.
 */

interface PersonItem {
  id: number;
  name: string;
  email: string;
  tripCount: number;
  updatedAt: string | null;
}

interface ListResponse {
  items: PersonItem[];
  nextCursor: string | null;
}

export default function ClientsList() {
  const [items, setItems] = useState<PersonItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [loading, setLoading] = useState(true);
  const showSkeleton = useDelayedLoading(loading);
  const [error, setError] = useState<string | null>(null);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const requestSeq = useRef(0);
  // UI round 2 Drop 3: two-pane tablet mode selects instead of
  // navigating; the detail renders beside the list.
  const twoPane = useTwoPane();
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [detail, setDetail] = useState<PersonDetail | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const detailSeq = useRef(0);

  async function selectPerson(id: number) {
    const seq = ++detailSeq.current;
    setSelectedId(id);
    setDetailError(null);
    try {
      const res = await fetch(`/api/m/people/${id}`);
      const data = (await res.json().catch(() => null)) as PersonDetail | null;
      if (seq !== detailSeq.current) return;
      if (!res.ok || !data) {
        setDetailError("Couldn't load that client. Try again.");
        return;
      }
      setDetail(data);
    } catch {
      if (seq === detailSeq.current) {
        setDetailError("Couldn't reach the server. Check your connection and try again.");
      }
    }
  }

  const load = useCallback(
    async (opts: { append?: boolean; cursor?: string | null } = {}) => {
      const seq = ++requestSeq.current;
      setLoading(true);
      setError(null);
      try {
        const url = new URL("/api/m/people", window.location.origin);
        if (q.trim()) url.searchParams.set("q", q.trim());
        if (opts.cursor) url.searchParams.set("cursor", opts.cursor);
        const res = await fetch(url.toString());
        const data = (await res.json().catch(() => null)) as ListResponse | null;
        if (seq !== requestSeq.current) return;
        if (!res.ok || !data) {
          setError("Couldn't load your client book. Try again.");
          return;
        }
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
    [q]
  );

  useEffect(() => {
    load();
  }, [load]);

  function onSearchChange(value: string) {
    setQ(value);
    if (searchTimer.current) clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(() => load(), 250);
  }

  return (
    <div className={twoPane ? "flex items-start gap-4" : ""}>
      <div className={twoPane ? "w-[340px] shrink-0" : ""}>
      <input
        type="search"
        value={q}
        onChange={(e) => onSearchChange(e.target.value)}
        placeholder="Search name or email"
        className={INPUT_CLASSES}
        aria-label="Search clients"
      />

      <a
        href="/api/clients/export"
        download
        className="mt-3 w-full rounded-ui border border-ui-border-strong bg-surface px-4 py-2 min-h-11 inline-flex items-center justify-center gap-2 font-sans text-ui-secondary font-medium text-ui-text transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
      >
        <Download size={16} aria-hidden="true" />
        Download client list (CSV)
      </a>
      <p className="font-sans text-ui-caption text-ui-muted mt-1">
        Saves a spreadsheet of your client book to this phone.
      </p>

      {error && <p className="font-sans text-ui-secondary text-ui-danger mt-3">{error}</p>}

      {loading && items.length === 0 ? (
        showSkeleton ? (
          <div className="mt-4">
            <SkeletonList />
          </div>
        ) : null
      ) : items.length === 0 ? (
        <EmptyState
          icon={Users}
          title={
            q.trim()
              ? "Nothing matches that search."
              : "Your client book is empty. People are added as you invite travellers."
          }
        />
      ) : (
        <>
          <ListGroup className="mt-3">
            {items.map((person) => (
              <ListRow
                key={person.id}
                {...(twoPane
                  ? { onPress: () => void selectPerson(person.id) }
                  : { href: `/m/people/${person.id}` })}
                chevron
                className={twoPane && person.id === selectedId ? "bg-primary/5" : ""}
                leading={
                  <span
                    className="h-11 w-11 rounded-full bg-primary/10 text-[var(--color-primary-text)] shrink-0 flex items-center justify-center font-sans text-ui-secondary font-semibold"
                    aria-hidden="true"
                  >
                    {initials(person.name)}
                  </span>
                }
                title={person.name}
                subtitle={
                  <>
                    <span className="block break-all">{person.email}</span>
                    <span className="block">
                      {person.tripCount === 0
                        ? "No trips yet"
                        : `${person.tripCount} ${person.tripCount === 1 ? "trip" : "trips"}`}
                    </span>
                  </>
                }
              />
            ))}
          </ListGroup>
          {nextCursor && (
            <button
              type="button"
              disabled={loading}
              onClick={() => load({ append: true, cursor: nextCursor })}
              className="w-full mt-3 rounded-ui border border-ui-border-strong bg-surface py-2 font-sans text-ui-secondary font-medium text-ui-text disabled:opacity-50 min-h-11 transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
            >
              {loading ? "Loading…" : "Show more"}
            </button>
          )}
        </>
      )}
      </div>

      {twoPane && (
        <div className="min-w-0 flex-1">
          {detailError ? (
            <p className="font-sans text-ui-secondary text-ui-danger">{detailError}</p>
          ) : detail ? (
            <PersonDetailScreen key={detail.person.id} detail={detail} hideBack />
          ) : (
            <p className="text-ui-secondary text-ui-muted">
              Tap a client to see their details.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}
