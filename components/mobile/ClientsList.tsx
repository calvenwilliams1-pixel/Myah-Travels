"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";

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
  const [error, setError] = useState<string | null>(null);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const requestSeq = useRef(0);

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
    <div>
      <input
        type="search"
        value={q}
        onChange={(e) => onSearchChange(e.target.value)}
        placeholder="Search name or email"
        className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
        aria-label="Search clients"
      />

      {error && <p className="text-sm text-red-700 mt-3">{error}</p>}

      {loading && items.length === 0 ? (
        <p className="text-sm text-gray-500 mt-4">Loading…</p>
      ) : items.length === 0 ? (
        <p className="text-sm text-gray-500 mt-4">
          {q.trim()
            ? "Nothing matches that search."
            : "Your client book is empty. People are added as you invite travellers."}
        </p>
      ) : (
        <div className="space-y-3 mt-3">
          {items.map((person) => (
            <Link
              key={person.id}
              href={`/m/people/${person.id}`}
              className="block bg-white border border-gray-200 rounded-lg p-3 shadow-sm"
            >
              <p className="font-medium text-gray-900 truncate">{person.name}</p>
              <p className="text-sm text-gray-600 break-all">{person.email}</p>
              <p className="text-xs text-gray-500 mt-0.5">
                {person.tripCount === 0
                  ? "No trips yet"
                  : `${person.tripCount} ${person.tripCount === 1 ? "trip" : "trips"}`}
              </p>
            </Link>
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
    </div>
  );
}
