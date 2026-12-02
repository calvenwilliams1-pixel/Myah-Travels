"use client";

import React, { useState, type ReactNode } from "react";

/**
 * Card-mode text item: title + 3-line clamp, tap to expand inline.
 * The text node itself is rendered (and sanitized) server-side by
 * WallItemRenderer and passed as children; this component only owns
 * the expand/collapse chrome. Print CSS force-expands the clamp.
 *
 * Read-tracking: the first expand per item per browser session
 * records a document view (client mode only — the server ignores
 * admin sessions and promo portals).
 */

const trackedItems = new Set<number>();

function trackExpand(itemId: number) {
  if (trackedItems.has(itemId)) return;
  trackedItems.add(itemId);
  void fetch("/api/portal/track-view", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ itemKind: "document", itemId }),
    keepalive: true,
  }).catch(() => undefined);
}

interface ExpandableTextProps {
  title: string;
  icon: string;
  description?: string | null;
  trackItemId?: number;
  children: ReactNode;
}

export default function ExpandableText({
  title,
  icon,
  description,
  trackItemId,
  children,
}: ExpandableTextProps) {
  const [expanded, setExpanded] = useState(false);

  const toggle = () => {
    if (!expanded && trackItemId !== undefined) trackExpand(trackItemId);
    setExpanded((v) => !v);
  };

  return (
    <div className="relative bg-white border border-gray-200 rounded-lg p-4 shadow-sm">
      <h3 className="font-semibold text-gray-900 break-words">
        <span aria-hidden="true">{icon}</span> {title}
      </h3>
      {description && <p className="mt-1 text-sm text-gray-600 break-words [overflow-wrap:anywhere]">{description}</p>}
      <div className={expanded ? "" : "wall-text-clamp line-clamp-3"}>
        {children}
      </div>
      {!expanded && (
        <button
          type="button"
          onClick={toggle}
          aria-expanded={false}
          aria-label={`Read more: ${title}`}
          className="absolute inset-0 z-10 print:hidden"
        />
      )}
      <div className="mt-2 print:hidden">
        {expanded ? (
          <button
            type="button"
            onClick={toggle}
            aria-expanded={true}
            className="text-sm font-medium text-primary hover:underline"
          >
            Show less
          </button>
        ) : (
          <span className="text-sm font-medium text-primary" aria-hidden="true">
            Read more
          </span>
        )}
      </div>
    </div>
  );
}
