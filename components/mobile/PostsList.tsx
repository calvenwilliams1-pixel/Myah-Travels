"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";

interface PostItem {
  id: number;
  title: string;
  slug: string;
  status: string;
  excerpt: string | null;
  featuredImage: string | null;
  thumb320: string | null;
  updatedAt: string | null;
  publishedAt: string | null;
  scheduledAt: string | null;
  revision: number;
}

interface ListResponse {
  items: PostItem[];
  nextCursor: string | null;
  counts: { draft: number; published: number };
}

function fmtAgo(iso: string | null): string {
  if (!iso) return "";
  const mins = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60000));
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(iso).toLocaleDateString("en-CA", {
    month: "short",
    day: "numeric",
    timeZone: "America/Toronto",
  });
}

function fmtDate(iso: string | null): string {
  if (!iso) return "";
  return new Date(iso).toLocaleDateString("en-CA", {
    month: "short",
    day: "numeric",
    timeZone: "America/Toronto",
  });
}

export default function PostsList() {
  const [tab, setTab] = useState<"draft" | "published">("draft");
  const [items, setItems] = useState<PostItem[]>([]);
  const [counts, setCounts] = useState({ draft: 0, published: 0 });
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
        const url = new URL("/api/m/posts", window.location.origin);
        url.searchParams.set("status", tab);
        if (q.trim()) url.searchParams.set("q", q.trim());
        if (opts.cursor) url.searchParams.set("cursor", opts.cursor);
        const res = await fetch(url.toString());
        const data = (await res.json().catch(() => null)) as ListResponse | null;
        if (seq !== requestSeq.current) return;
        if (!res.ok || !data) {
          setError("Couldn't load your posts. Check your connection and try again.");
          return;
        }
        setItems((prev) => (opts.append ? [...prev, ...data.items] : data.items));
        setCounts(data.counts);
        setNextCursor(data.nextCursor);
      } catch {
        if (seq === requestSeq.current) {
          setError("Couldn't load your posts. Check your connection and try again.");
        }
      } finally {
        if (seq === requestSeq.current) setLoading(false);
      }
    },
    [tab, q]
  );

  useEffect(() => {
    void load();
  }, [load]);

  function onSearch(value: string) {
    setQ(value);
    if (searchTimer.current) clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(() => void load(), 300);
  }

  const total = counts.draft + counts.published;

  return (
    <div>
      <h1 className="text-xl font-semibold mb-4">Posts</h1>
      <Link
        href="/m/posts/new"
        className="block w-full rounded-lg bg-primary text-white text-center font-medium py-3 hover:opacity-90 mb-4"
      >
        + New post
      </Link>

      <div className="grid grid-cols-2 bg-gray-100 rounded-lg p-1 mb-4" role="tablist" aria-label="Post status">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "draft"}
          onClick={() => setTab("draft")}
          className={`py-2 rounded-md text-sm font-medium ${tab === "draft" ? "bg-white shadow-sm text-gray-900" : "text-gray-500"}`}
        >
          Drafts{counts.draft > 0 ? ` (${counts.draft})` : ""}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "published"}
          onClick={() => setTab("published")}
          className={`py-2 rounded-md text-sm font-medium ${tab === "published" ? "bg-white shadow-sm text-gray-900" : "text-gray-500"}`}
        >
          Published{counts.published > 0 ? ` (${counts.published})` : ""}
        </button>
      </div>

      {total > 8 && (
        <input
          type="search"
          value={q}
          onChange={(e) => onSearch(e.target.value)}
          placeholder="Search posts…"
          className="w-full border border-gray-300 rounded-lg px-3 py-2.5 mb-4 text-base"
        />
      )}

      {error && (
        <div className="bg-red-50 border border-red-200 text-red-700 rounded-lg p-3 mb-4 text-sm">
          {error}{" "}
          <button type="button" className="underline font-medium" onClick={() => void load()}>
            Try again
          </button>
        </div>
      )}

      {loading && items.length === 0 ? (
        <p className="text-sm text-gray-500">Loading…</p>
      ) : items.length === 0 && !error ? (
        <div className="text-center py-10">
          <p className="text-gray-600 mb-4">
            {tab === "draft"
              ? "No drafts yet. Start with a title — the words can come later."
              : "Nothing published yet. Your finished stories will live here."}
          </p>
          {tab === "draft" && (
            <Link
              href="/m/posts/new"
              className="inline-block rounded-lg bg-primary text-white font-medium px-6 py-3 hover:opacity-90"
            >
              Write your first post
            </Link>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {items.map((post) => (
            <Link
              key={post.id}
              href={`/m/posts/${post.id}`}
              className="flex gap-3 bg-white border border-gray-200 rounded-lg p-3 shadow-sm hover:border-gray-300"
            >
              {post.thumb320 ? (
                // eslint-disable-next-line @next/next/no-img-element -- pre-sized variant
                <img
                  src={post.thumb320}
                  alt=""
                  className="h-16 w-16 rounded-md object-cover border border-gray-200 shrink-0"
                />
              ) : (
                <span className="h-16 w-16 rounded-md bg-gray-100 border border-gray-200 shrink-0 flex items-center justify-center text-gray-400" aria-hidden="true">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="w-6 h-6">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5Z" />
                  </svg>
                </span>
              )}
              <span className="min-w-0 flex-1">
                <span className="block font-semibold text-gray-900 truncate">
                  {post.title || "Untitled post"}
                </span>
                <span className="block text-xs text-gray-500 mt-1">
                  {post.status === "published"
                    ? `Published ${fmtDate(post.publishedAt)}`
                    : post.status === "scheduled"
                      ? `Scheduled for ${fmtDate(post.scheduledAt)}`
                      : `Edited ${fmtAgo(post.updatedAt)}`}
                </span>
                {post.status === "scheduled" && (
                  <span className="inline-block mt-1.5 text-[11px] font-medium bg-amber-100 text-amber-800 rounded-full px-2 py-0.5">
                    Scheduled — manage on desktop
                  </span>
                )}
              </span>
            </Link>
          ))}
        </div>
      )}

      {nextCursor && (
        <button
          type="button"
          disabled={loading}
          onClick={() => void load({ append: true, cursor: nextCursor })}
          className="w-full mt-4 py-3 rounded-lg border border-gray-300 bg-white text-sm font-medium text-gray-700 disabled:opacity-50"
        >
          {loading ? "Loading…" : "Show more"}
        </button>
      )}
    </div>
  );
}
