"use client";

import React from "react";

export interface SuggestionItem {
  id: string;
  label: string;
  sub: string | null;
  fill: { address: string } | null;
  useCount: number;
  lastUsedAt: string;
  source: "entity" | "value";
}

/**
 * Inline suggestion list under a sheet field (suggestions on /m,
 * 2026-11-30). Rows are ≥48px. onPointerDown + preventDefault so
 * a tap wins the race against the input's blur. Renders nothing
 * when there are no matches — never a "no results" row.
 */
export default function SuggestionList({
  items,
  onPick,
}: {
  items: SuggestionItem[];
  onPick: (item: SuggestionItem) => void;
}) {
  if (items.length === 0) return null;
  return (
    <div className="rounded-ui border border-ui-border-strong bg-surface divide-y divide-ui-border overflow-hidden mb-3">
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          onPointerDown={(e) => {
            e.preventDefault();
            onPick(item);
          }}
          className="w-full text-left px-3 py-2 min-h-12 flex flex-col justify-center font-sans transition duration-press active:bg-canvas focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-inset"
        >
          <span className="text-ui-body text-ui-text leading-5">{item.label}</span>
          {item.sub && (
            <span className="text-ui-caption text-ui-muted leading-4">{item.sub}</span>
          )}
        </button>
      ))}
    </div>
  );
}
