"use client";

import React, { useState, type ReactNode } from "react";

/**
 * Notices strip on the client wall: pinned first, then newest.
 * The first three show; older ones hide behind an "Earlier notices"
 * expander. Pinned notices are always fully visible; unpinned ones
 * clamp to two lines and expand on tap. Content is PLAIN TEXT —
 * rendered as React text nodes (escaped by construction), never
 * HTML. URLs are auto-linked. Print CSS shows everything.
 */

export interface PortalWallNotice {
  id: number;
  title: string;
  content: string;
  isPinned: boolean | number | null;
  createdAt: string | null;
  /** Urgent notices carry an Important badge (0044). */
  isUrgent?: boolean | number | null;
}

const VISIBLE_COUNT = 3;

function renderNoticeText(content: string): ReactNode {
  const parts = content.split(/(https?:\/\/[^\s]+)/g);
  return parts.map((part, i) =>
    /^https?:\/\//.test(part) ? (
      <a
        key={i}
        href={part}
        target="_blank"
        rel="noopener noreferrer"
        className="text-primary underline break-all"
      >
        {part}
      </a>
    ) : (
      <span key={i}>{part}</span>
    )
  );
}

function formatNoticeDate(createdAt: string | null): string {
  if (!createdAt) return "";
  // CURRENT_TIMESTAMP stores "YYYY-MM-DD HH:MM:SS" (UTC); app-written
  // values are ISO. Normalize, then format in the site timezone so
  // server and client renders agree.
  const iso = createdAt.includes("T") ? createdAt : `${createdAt.replace(" ", "T")}Z`;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-CA", {
    month: "short",
    day: "numeric",
    timeZone: "America/Toronto",
  });
}

function NoticeCard({ notice }: { notice: PortalWallNotice }) {
  const pinned = Boolean(notice.isPinned);
  const urgent = Boolean(notice.isUrgent);
  const [expanded, setExpanded] = useState(pinned);
  const date = formatNoticeDate(notice.createdAt);

  return (
    <article
      className={`relative bg-white border rounded-lg shadow-sm p-3 sm:p-4 ${
        pinned ? "border-primary/40 border-l-4 border-l-primary" : "border-gray-200"
      }`}
    >
      <div className="flex items-baseline gap-2">
        {pinned && (
          <span className="text-xs font-semibold uppercase tracking-wide text-primary">
            Pinned
          </span>
        )}
        {urgent && (
          <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold uppercase tracking-wide text-amber-800">
            Important
          </span>
        )}
        <h3 className="min-w-0 font-semibold text-gray-900 break-words">{notice.title}</h3>
        {date && <span className="ml-auto shrink-0 text-xs text-gray-500">{date}</span>}
      </div>
      <div
        className={`mt-1 text-sm text-gray-700 whitespace-pre-wrap break-words [overflow-wrap:anywhere] ${
          expanded ? "" : "wall-text-clamp line-clamp-2"
        }`}
      >
        {renderNoticeText(notice.content)}
      </div>
      {!pinned && !expanded && (
        <button
          type="button"
          onClick={() => setExpanded(true)}
          aria-expanded={false}
          aria-label={`Read notice: ${notice.title}`}
          className="absolute inset-0 z-10 print:hidden"
        />
      )}
      {!pinned && expanded && (
        <button
          type="button"
          onClick={() => setExpanded(false)}
          aria-expanded={true}
          className="mt-1 text-sm font-medium text-primary hover:underline print:hidden"
        >
          Show less
        </button>
      )}
    </article>
  );
}

export default function NoticeStrip({ notices }: { notices: PortalWallNotice[] }) {
  const [showEarlier, setShowEarlier] = useState(false);
  if (notices.length === 0) return null;

  const visible = notices.slice(0, VISIBLE_COUNT);
  const earlier = notices.slice(VISIBLE_COUNT);

  return (
    <section id="notices" aria-label="Notices" className="wall-notices mb-6">
      <h2 className="text-sm font-semibold uppercase tracking-wide text-gray-500 mb-2">
        Notices
      </h2>
      <div className="space-y-3">
        {visible.map((n) => (
          <NoticeCard key={n.id} notice={n} />
        ))}
      </div>
      {earlier.length > 0 && (
        <>
          <div className={`wall-earlier-notices mt-3 space-y-3 ${showEarlier ? "" : "hidden"}`}>
            {earlier.map((n) => (
              <NoticeCard key={n.id} notice={n} />
            ))}
          </div>
          <button
            type="button"
            onClick={() => setShowEarlier((v) => !v)}
            aria-expanded={showEarlier}
            className="mt-3 text-sm font-medium text-primary hover:underline print:hidden"
          >
            {showEarlier ? "Hide earlier notices" : `Earlier notices (${earlier.length})`}
          </button>
        </>
      )}
    </section>
  );
}
