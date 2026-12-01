"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { PenLine, Plus } from "lucide-react";
import { Icon } from "@/components/ui/Icon";
import { INPUT_CLASSES } from "@/components/ui/Field";
import { SkeletonList } from "@/components/ui/Skeleton";
import { PhotoTile } from "@/components/ui/PhotoTile";
import { useDelayedLoading } from "@/lib/client/use-delayed-loading";
import { ListGroup } from "@/components/ui/ListGroup";
import { ListRow } from "@/components/ui/ListRow";
import { Chip } from "@/components/ui/Chip";
import { EmptyState } from "@/components/ui/EmptyState";

/*
 * UI polish pass (2026-11-30): grouped card rows on the tinted
 * canvas, 56px cover thumbnails, Draft/Published status chips,
 * chevron affordance, EmptyState primitive. Data flow, copy, aria
 * and routes unchanged.
 */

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

const PRIMARY_LINK_CLASSES =
  "flex min-h-11 items-center justify-center gap-2 rounded-ui bg-primary px-4 py-3 font-sans text-ui-row font-medium text-[var(--color-on-primary)] transition duration-press hover:bg-primary-dark active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2";

export default function PostsList() {
  const [tab, setTab] = useState<"draft" | "published">("draft");
  const [items, setItems] = useState<PostItem[]>([]);
  const [counts, setCounts] = useState({ draft: 0, published: 0 });
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [loading, setLoading] = useState(true);
  const showSkeleton = useDelayedLoading(loading);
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
      <h1 className="font-sans text-ui-title font-semibold text-ui-text mb-4">Posts</h1>
      <Link href="/m/posts/new" className={`${PRIMARY_LINK_CLASSES} w-full mb-4`}>
        <Icon icon={Plus} size={18} /> New post
      </Link>

      <div className="grid grid-cols-2 bg-black/[0.05] rounded-ui p-1 mb-4" role="tablist" aria-label="Post status">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "draft"}
          onClick={() => setTab("draft")}
          className={`min-h-11 py-2 rounded-ui-sm font-sans text-ui-secondary font-medium transition duration-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${tab === "draft" ? "bg-surface shadow-card text-ui-text" : "text-ui-muted"}`}
        >
          Drafts{counts.draft > 0 ? ` (${counts.draft})` : ""}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "published"}
          onClick={() => setTab("published")}
          className={`min-h-11 py-2 rounded-ui-sm font-sans text-ui-secondary font-medium transition duration-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${tab === "published" ? "bg-surface shadow-card text-ui-text" : "text-ui-muted"}`}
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
          className={`${INPUT_CLASSES} mb-4`}
        />
      )}

      {error && (
        <div className="bg-ui-danger-bg border border-ui-danger/20 text-ui-danger rounded-ui p-3 mb-4 font-sans text-ui-secondary">
          {error}{" "}
          <button type="button" className="underline font-medium" onClick={() => void load()}>
            Try again
          </button>
        </div>
      )}

      {loading && items.length === 0 ? (
        showSkeleton ? (
          <SkeletonList />
        ) : null
      ) : items.length === 0 && !error ? (
        <EmptyState
          icon={PenLine}
          title={
            tab === "draft"
              ? "No drafts yet. Start with a title — the words can come later."
              : "Nothing published yet. Your finished stories will live here."
          }
          action={
            tab === "draft" ? (
              <Link href="/m/posts/new" className={PRIMARY_LINK_CLASSES}>
                Write your first post
              </Link>
            ) : undefined
          }
        />
      ) : (
        <ListGroup className="md:grid md:grid-cols-2 md:gap-3 md:divide-y-0 md:overflow-visible md:border-0 md:bg-transparent md:shadow-none">
          {items.map((post) => (
            <ListRow
              key={post.id}
              href={`/m/posts/${post.id}`}
              chevron
              className="md:rounded-ui-lg md:border md:border-ui-border md:bg-surface md:shadow-card"
              leading={
                post.thumb320 ? (
                  <PhotoTile src={post.thumb320} className="h-14 w-14 shrink-0" />
                ) : (
                  <span
                    className="h-14 w-14 rounded-ui bg-black/[0.04] border border-ui-border shrink-0 flex items-center justify-center text-ui-subtle"
                    aria-hidden="true"
                  >
                    <Icon icon={PenLine} size={20} />
                  </span>
                )
              }
              title={post.title || "Untitled post"}
              subtitle={
                <>
                  {post.status === "published"
                    ? `Published ${fmtDate(post.publishedAt)}`
                    : post.status === "scheduled"
                      ? `Scheduled for ${fmtDate(post.scheduledAt)}`
                      : `Edited ${fmtAgo(post.updatedAt)}`}
                  {post.status === "scheduled" && (
                    <span className="mt-2 block">
                      <Chip tone="warning">Scheduled — manage on desktop</Chip>
                    </span>
                  )}
                </>
              }
              trailing={
                post.status === "published" ? (
                  <Chip tone="success">Published</Chip>
                ) : post.status === "scheduled" ? undefined : (
                  <Chip tone="neutral">Draft</Chip>
                )
              }
            />
          ))}
        </ListGroup>
      )}

      {nextCursor && (
        <button
          type="button"
          disabled={loading}
          onClick={() => void load({ append: true, cursor: nextCursor })}
          className="w-full mt-4 min-h-11 py-3 rounded-ui border border-ui-border-strong bg-surface font-sans text-ui-secondary font-medium text-ui-text transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50"
        >
          {loading ? "Loading…" : "Show more"}
        </button>
      )}
    </div>
  );
}
