"use client";

import React, { useEffect, useState } from "react";
import { LayoutGrid, X } from "lucide-react";
import { canBeFull, resolveDisplayMode } from "@/lib/portal-items/display-mode";
import { EmptyState } from "@/components/ui/EmptyState";
import { Icon } from "@/components/ui/Icon";

interface PortalItem {
  id: number;
  sourceType: string;
  resolvedTitle: string;
  resolvedType: string;
  resolvedCategory: string | null;
  position: number;
  isVisible?: boolean;
  displayMode?: string | null;
}

interface PortalItemsListProps {
  portalId: number;
  items: PortalItem[];
  onChanged: () => void;
}

export default function PortalItemsList({ portalId, items, onChanged }: PortalItemsListProps) {
  const [orderedItems, setOrderedItems] = useState(items);

  // Sync local state when the parent passes new items (e.g. after onChanged()
  // refetches following a PATCH). Without this, the component keeps rendering
  // the stale initial props.
  useEffect(() => {
    setOrderedItems(items);
  }, [items]);

  async function moveItem(index: number, direction: "up" | "down") {
    const newIndex = direction === "up" ? index - 1 : index + 1;
    if (newIndex < 0 || newIndex >= orderedItems.length) return;

    const updated = [...orderedItems];
    [updated[index], updated[newIndex]] = [updated[newIndex], updated[index]];
    setOrderedItems(updated);

    // Persist order
    await fetch(`/api/portal/${portalId}/reorder`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orderedIds: updated.map((i) => i.id) }),
    });
  }

  async function removeItem(itemId: number) {
    if (!confirm("Remove this item from the portal?")) return;

    await fetch(`/api/portal/${portalId}/items/${itemId}`, { method: "DELETE" });
    onChanged();
  }

  async function updateVisibility(itemId: number, isVisible: boolean) {
    const res = await fetch(
      `/api/portal/${portalId}/items/${itemId}/visibility`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isVisible }),
      }
    );
    if (!res.ok) {
      console.error("Failed to update visibility", await res.text());
      return;
    }
    onChanged();
  }

  // "How it appears" (parity pass, 2026-12-01): same words and rules
  // as the phone wall sheet — PDFs are card-only.
  async function updateDisplayMode(itemId: number, displayMode: "card" | "full") {
    const res = await fetch(`/api/portal/${portalId}/items/${itemId}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": crypto.randomUUID(),
      },
      body: JSON.stringify({ displayMode }),
    });
    if (!res.ok) {
      console.error("Failed to update display mode", await res.text());
      return;
    }
    onChanged();
  }

  if (orderedItems.length === 0) {
    return (
      <EmptyState
        size="sm"
        icon={LayoutGrid}
        title="Nothing on the wall yet. Add your first item above."
      />
    );
  }

  return (
    <div className="space-y-2">
      {orderedItems.map((item, index) => (
        <div
          key={item.id}
          className="flex flex-wrap items-center gap-x-3 gap-y-2 p-3 border border-gray-200 rounded-lg"
        >
          <div className="flex shrink-0 flex-col gap-1">
            <button
              onClick={() => moveItem(index, "up")}
              disabled={index === 0}
              className="text-gray-500 hover:text-gray-600 disabled:opacity-30"
              aria-label="Move up"
            >
              ↑
            </button>
            <button
              onClick={() => moveItem(index, "down")}
              disabled={index === orderedItems.length - 1}
              className="text-gray-500 hover:text-gray-600 disabled:opacity-30"
              aria-label="Move down"
            >
              ↓
            </button>
          </div>

          <div className="flex-1 min-w-0 basis-40">
            <p className="font-medium break-words">{item.resolvedTitle}</p>
            <p className="text-xs text-gray-500">
              {item.resolvedType} · {item.resolvedCategory || "no category"} ·{" "}
              {item.sourceType === "library"
                ? "Library"
                : item.sourceType === "itinerary"
                  ? "Itinerary"
                  : item.sourceType === "itinerary_glance"
                    ? "At a Glance"
                    : item.sourceType === "itinerary_today"
                      ? "Day by Day"
                      : "Portal-specific"}
            </p>
          </div>

          <div className="flex shrink-0 flex-col gap-0.5">
            <label className="flex items-center gap-1 cursor-pointer text-xs text-gray-600">
              <input
                type="checkbox"
                checked={item.isVisible !== false}
                onChange={(e) => updateVisibility(item.id, e.target.checked)}
                className="w-3.5 h-3.5"
                aria-label="Visible to clients"
              />
              Visible
            </label>
            <span className="text-[11px] text-gray-500">
              Clients can't see or open this while hidden
            </span>
          </div>

          <div className="flex min-w-0 flex-col gap-0.5">
            <label className="text-xs text-gray-600" htmlFor={`display-mode-${item.id}`}>
              How it appears
            </label>
            <select
              id={`display-mode-${item.id}`}
              value={resolveDisplayMode({
                sourceType: item.sourceType,
                type: item.resolvedType,
                displayMode: item.displayMode,
              })}
              disabled={
                !canBeFull({
                  sourceType: item.sourceType,
                  type: item.resolvedType,
                  displayMode: item.displayMode,
                })
              }
              onChange={(e) =>
                updateDisplayMode(item.id, e.target.value as "card" | "full")
              }
              className="max-w-full text-xs rounded border border-gray-300 px-1.5 py-1 bg-white disabled:opacity-50"
              title={
                item.resolvedType === "pdf"
                  ? "PDFs open in the document viewer."
                  : undefined
              }
            >
              <option value="card">Card — travellers tap to open</option>
              <option value="full">Full — visible on the wall</option>
            </select>
            {item.resolvedType === "pdf" && (
              <span className="text-[11px] text-gray-500">
                PDFs open in the document viewer.
              </span>
            )}
          </div>

          <button
            onClick={() => removeItem(item.id)}
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center text-red-500 hover:text-red-700"
            aria-label="Remove item"
          >
            <Icon icon={X} size={16} />
          </button>
        </div>
      ))}
    </div>
  );
}
