"use client";

import React, { useEffect, useRef, useState } from "react";
import type {
  MobileLibraryPick,
  MobileWallItem,
} from "@/lib/mobile-api/portals";

/**
 * Wall Content (phone). Hide/show is the everyday action; remove
 * comes with Undo; reorder is up/down buttons (drag fights scroll
 * in the TWA). "+ Add from Library" attaches existing library items
 * — new content is made in Posts, never here.
 */

const TYPE_LABEL: Record<string, string> = {
  pdf: "PDF",
  image: "Photo",
  text: "Text",
  itinerary: "Itinerary",
};

export default function WallScreen({
  portalId,
  initialItems,
  initialLibrary,
}: {
  portalId: number;
  initialItems: MobileWallItem[];
  initialLibrary: MobileLibraryPick[];
}) {
  const [items, setItems] = useState<MobileWallItem[]>(initialItems);
  const [library, setLibrary] = useState<MobileLibraryPick[]>(initialLibrary);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerQ, setPickerQ] = useState("");
  const [toast, setToast] = useState<{ tombstoneId: number; label: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Back button closes the picker sheet (same pattern as the photo picker).
  useEffect(() => {
    if (!pickerOpen) return;
    const onPop = () => setPickerOpen(false);
    window.history.pushState({ wallPicker: true }, "");
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [pickerOpen]);

  function closePicker() {
    if (window.history.state?.wallPicker) window.history.back();
    else setPickerOpen(false);
  }

  async function refetch() {
    try {
      const res = await fetch(`/api/m/portals/${portalId}/items`);
      const data = await res.json().catch(() => null);
      if (res.ok) {
        if (Array.isArray(data?.items)) setItems(data.items);
        if (Array.isArray(data?.library)) setLibrary(data.library);
      }
    } catch {
      // ignore
    }
  }

  async function toggleVisible(item: MobileWallItem) {
    const next = !item.isVisible;
    setItems((prev) =>
      prev.map((i) => (i.id === item.id ? { ...i, isVisible: next } : i))
    );
    try {
      const res = await fetch(`/api/m/portals/${portalId}/items/${item.id}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({ isVisible: next }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        setError(data?.error?.message ?? "Couldn't save. Try again.");
        void refetch();
      }
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
      void refetch();
    }
  }

  async function move(index: number, dir: -1 | 1) {
    const target = index + dir;
    if (target < 0 || target >= items.length) return;
    const next = [...items];
    const [moved] = next.splice(index, 1);
    next.splice(target, 0, moved);
    setItems(next);
    try {
      const res = await fetch(`/api/m/portals/${portalId}/items/reorder`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({ itemIds: next.map((i) => i.id) }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        setError(data?.error?.message ?? "Couldn't save the order. Try again.");
        void refetch();
      }
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
      void refetch();
    }
  }

  async function remove(item: MobileWallItem) {
    setItems((prev) => prev.filter((i) => i.id !== item.id));
    try {
      const res = await fetch(`/api/m/portals/${portalId}/items/${item.id}`, {
        method: "DELETE",
        headers: { "Idempotency-Key": crypto.randomUUID() },
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.tombstoneId) {
        if (toastTimer.current) clearTimeout(toastTimer.current);
        setToast({ tombstoneId: data.tombstoneId, label: item.title });
        toastTimer.current = setTimeout(() => setToast(null), 8000);
        setLibrary((prev) =>
          prev.map((l) =>
            l.id === item.contentLibraryId ? { ...l, attached: false } : l
          )
        );
      } else if (!res.ok) {
        setError(data?.error?.message ?? "Couldn't remove it. Try again.");
        void refetch();
      }
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
      void refetch();
    }
  }

  async function bringBack(tombstoneId: number) {
    setToast(null);
    try {
      const res = await fetch(`/api/m/undo/${tombstoneId}`, {
        method: "POST",
        headers: { "Idempotency-Key": crypto.randomUUID() },
      });
      if (res.ok) void refetch();
      else setError("That can no longer be brought back.");
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    }
  }

  async function attach(pick: MobileLibraryPick) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/m/portals/${portalId}/items`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({ contentLibraryId: pick.id }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok) {
        setLibrary((prev) =>
          prev.map((l) => (l.id === pick.id ? { ...l, attached: true } : l))
        );
        void refetch();
      } else {
        setError(data?.error?.message ?? "Couldn't add it. Try again.");
      }
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  const filteredLibrary = library.filter((l) =>
    pickerQ.trim()
      ? l.title.toLowerCase().includes(pickerQ.trim().toLowerCase())
      : true
  );

  return (
    <div>
      <button
        type="button"
        onClick={() => setPickerOpen(true)}
        className="w-full rounded-lg bg-primary text-white font-medium py-3 mb-4"
      >
        + Add from Library
      </button>

      {error && (
        <p className="rounded-lg bg-red-50 border border-red-200 text-red-800 text-sm px-3 py-2 mb-3">
          {error}
        </p>
      )}

      {items.length === 0 && (
        <p className="text-sm text-gray-500 py-6 text-center">
          Nothing on the wall yet. Add your first item above.
        </p>
      )}

      {items.map((item, index) => (
        <div
          key={item.id}
          className={`rounded-xl bg-white border border-gray-200 p-3 mb-2 ${
            item.isVisible ? "" : "opacity-60"
          }`}
        >
          <div className="flex items-start gap-3">
            {item.type === "image" && item.filePath && (
              // eslint-disable-next-line @next/next/no-img-element -- wall thumbnail
              <img
                src={
                  item.filePath.startsWith("/")
                    ? item.filePath
                    : `/api/uploads/${item.filePath}`
                }
                alt=""
                className="h-12 w-16 rounded-md object-cover border border-gray-200 shrink-0"
              />
            )}
            <div className="flex-1 min-w-0">
              <p className="text-sm font-medium text-gray-900 truncate">{item.title}</p>
              <div className="flex flex-wrap gap-1.5 mt-1">
                <span className="text-xs bg-gray-100 text-gray-600 rounded-full px-2 py-0.5">
                  {TYPE_LABEL[item.type] ?? item.type}
                </span>
                {item.category && (
                  <span className="text-xs bg-gray-100 text-gray-600 rounded-full px-2 py-0.5">
                    {item.category}
                  </span>
                )}
                {!item.isVisible && (
                  <span className="text-xs bg-amber-100 text-amber-800 rounded-full px-2 py-0.5 font-medium">
                    Hidden
                  </span>
                )}
                {item.isMissing && (
                  <span className="text-xs bg-red-100 text-red-700 rounded-full px-2 py-0.5 font-medium">
                    Deleted from library
                  </span>
                )}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2 mt-3">
            <button
              type="button"
              onClick={() => void toggleVisible(item)}
              className="flex-1 rounded-lg border border-gray-300 text-sm font-medium py-2"
            >
              {item.isVisible ? "👁 Hide" : "👁 Show"}
            </button>
            <button
              type="button"
              disabled={index === 0}
              onClick={() => void move(index, -1)}
              className="rounded-lg border border-gray-300 text-sm font-medium px-3 py-2 disabled:opacity-40"
              aria-label="Move up"
            >
              ↑
            </button>
            <button
              type="button"
              disabled={index === items.length - 1}
              onClick={() => void move(index, 1)}
              className="rounded-lg border border-gray-300 text-sm font-medium px-3 py-2 disabled:opacity-40"
              aria-label="Move down"
            >
              ↓
            </button>
            <button
              type="button"
              onClick={() => void remove(item)}
              className="rounded-lg border border-red-200 text-red-600 text-sm font-medium px-3 py-2"
              aria-label="Remove from wall"
            >
              Remove
            </button>
          </div>
        </div>
      ))}

      {/* Library picker sheet */}
      {pickerOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/40"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-2xl max-h-[92vh] overflow-y-auto rounded-t-2xl bg-white p-4 pb-6 shadow-xl">
            <div className="flex items-center justify-between mb-3">
              <h2 className="font-semibold text-gray-900">Add from Library</h2>
              <button
                type="button"
                onClick={closePicker}
                className="text-gray-500 text-xl leading-none px-2"
                aria-label="Close"
              >
                ×
              </button>
            </div>
            <input
              type="search"
              value={pickerQ}
              onChange={(e) => setPickerQ(e.target.value)}
              placeholder="Search your library…"
              className="w-full rounded-lg border border-gray-300 px-3 py-2.5 mb-3"
            />
            {filteredLibrary.length === 0 && (
              <p className="text-sm text-gray-500 py-4 text-center">
                Nothing in the library yet. Guides and documents you save on the
                computer show up here.
              </p>
            )}
            {filteredLibrary.map((pick) => (
              <div
                key={pick.id}
                className="flex items-center gap-3 rounded-xl border border-gray-200 p-3 mb-2"
              >
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-gray-900 truncate">{pick.title}</p>
                  <p className="text-xs text-gray-500 mt-0.5">
                    {TYPE_LABEL[pick.type] ?? pick.type}
                    {pick.category ? ` · ${pick.category}` : ""}
                  </p>
                </div>
                {pick.attached ? (
                  <span className="text-sm font-medium text-primary">On the wall ✓</span>
                ) : (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void attach(pick)}
                    className="rounded-lg bg-primary text-white text-sm font-medium px-3 py-2 disabled:opacity-50"
                  >
                    Add
                  </button>
                )}
              </div>
            ))}
            <button
              type="button"
              onClick={closePicker}
              className="w-full mt-2 rounded-lg border border-gray-300 font-medium py-3"
            >
              Done
            </button>
          </div>
        </div>
      )}

      {/* Undo toast */}
      {toast && (
        <div className="fixed bottom-24 inset-x-4 z-50 max-w-2xl mx-auto">
          <div className="rounded-xl bg-gray-900 text-white px-4 py-3 flex items-center justify-between shadow-xl">
            <span className="text-sm truncate">Removed “{toast.label}”</span>
            <button
              type="button"
              onClick={() => void bringBack(toast.tombstoneId)}
              className="text-sm font-semibold text-white underline px-2 shrink-0"
            >
              Undo
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
