"use client";

import React, { useState, useEffect, useRef } from "react";
import { FolderOpen, Luggage, X } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Icon } from "@/components/ui/Icon";
import AddContentModal from "@/components/admin/content-library/AddContentModal";
import EditContentModal from "@/components/admin/content-library/EditContentModal";

interface LibraryItem {
  id: number;
  title: string;
  description: string | null;
  type: string;
  category: string | null;
  filePath: string | null;
  textContent: string | null;
  createdAt: string;
  usageCount?: number;
  portalIds?: number[];
}

interface PortalOption {
  id: number;
  name: string;
  departureDate: string | null;
  returnDate: string | null;
}

const CATEGORIES = ["all", "guide", "checklist", "faq", "alert", "document", "other"];

/**
 * Content library (desktop, parity pass 2026-12-01): usage counts
 * ("On N trips"), delete-with-count warning, undo toast, title +
 * description search, "Add to a trip" picker, friendly empty states
 * — the phone library screen's twin, same words.
 */
export default function ContentLibraryPage() {
  const [items, setItems] = useState<LibraryItem[]>([]);
  const [category, setCategory] = useState("all");
  const [search, setSearch] = useState("");
  const [showAddModal, setShowAddModal] = useState(false);
  const [editingItem, setEditingItem] = useState<LibraryItem | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<LibraryItem | null>(null);
  const [tripPicker, setTripPicker] = useState<LibraryItem | null>(null);
  const [portals, setPortals] = useState<PortalOption[]>([]);
  const [toast, setToast] = useState<{ item: LibraryItem } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  async function fetchItems() {
    setIsLoading(true);
    const params = new URLSearchParams();
    if (category !== "all") params.set("category", category);
    if (search.trim()) params.set("search", search.trim());
    const qs = params.toString();
    const res = await fetch(`/api/content-library${qs ? `?${qs}` : ""}`);
    const data = await res.json().catch(() => null);
    setItems(data?.items || []);
    setIsLoading(false);
  }

  useEffect(() => {
    fetchItems();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [category, search]);

  async function doDelete(item: LibraryItem) {
    setConfirmDelete(null);
    setItems((prev) => prev.filter((i) => i.id !== item.id));
    try {
      const res = await fetch(`/api/content-library/${item.id}`, { method: "DELETE" });
      if (res.ok) {
        if (toastTimer.current) clearTimeout(toastTimer.current);
        setToast({ item });
        toastTimer.current = setTimeout(() => setToast(null), 8000);
      } else {
        setError("Couldn't remove it. Try again.");
        fetchItems();
      }
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
      fetchItems();
    }
  }

  function requestDelete(item: LibraryItem) {
    // Confirm only when the item is on trips (phone rule).
    if ((item.usageCount ?? 0) > 0) setConfirmDelete(item);
    else void doDelete(item);
  }

  async function undoDelete(item: LibraryItem) {
    setToast(null);
    try {
      const res = await fetch(`/api/content-library/${item.id}/restore`, {
        method: "POST",
      });
      if (res.ok) fetchItems();
      else setError("That can no longer be brought back.");
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    }
  }

  async function openTripPicker(item: LibraryItem) {
    setError(null);
    setTripPicker(item);
    try {
      const res = await fetch("/api/portals");
      const data = await res.json().catch(() => null);
      setPortals(data?.portals ?? []);
    } catch {
      setPortals([]);
    }
  }

  async function attachToTrip(item: LibraryItem, portal: PortalOption) {
    try {
      const res = await fetch(`/api/portal/${portal.id}/items`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contentLibraryId: item.id }),
      });
      const data = await res.json().catch(() => null);
      if (data?.success) {
        // Mark it attached right away; counts refresh on close.
        setTripPicker((prev) =>
          prev
            ? {
                ...prev,
                portalIds: [...(prev.portalIds ?? []), portal.id],
                usageCount: (prev.usageCount ?? 0) + 1,
              }
            : prev
        );
        fetchItems();
      } else {
        setError("Couldn't add it to that trip. Try again.");
      }
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    }
  }

  const filtering = category !== "all" || search.trim() !== "";

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h2 className="text-2xl font-semibold">Content Library</h2>
        <Button onClick={() => setShowAddModal(true)}>+ Add Content</Button>
      </div>

      <input
        type="search"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        placeholder="Search saved guides and files…"
        aria-label="Search saved guides and files"
        className="w-full max-w-md px-3 py-2 border border-gray-300 rounded-lg text-sm focus:border-primary focus:outline-none"
      />

      <div className="flex gap-2 flex-wrap">
        {CATEGORIES.map((cat) => (
          <button
            key={cat}
            onClick={() => setCategory(cat)}
            className={`px-3 py-1 rounded-full text-sm font-medium transition-colors ${
              category === cat
                ? "bg-primary text-white"
                : "bg-gray-100 text-gray-600 hover:bg-gray-200"
            }`}
          >
            {cat.charAt(0).toUpperCase() + cat.slice(1)}
          </button>
        ))}
      </div>

      {error && (
        <p className="rounded-lg bg-red-50 border border-red-200 text-red-700 text-sm px-3 py-2">
          {error}
        </p>
      )}

      {isLoading ? (
        <p className="text-gray-500">Loading...</p>
      ) : items.length === 0 && !filtering ? (
        <Card padding="none">
          <EmptyState
            icon={FolderOpen}
            tone="amber"
            title="Nothing saved yet."
            body="Save a guide, checklist or file once, then drop it onto any trip."
            action={
              <Button onClick={() => setShowAddModal(true)}>Add your first one</Button>
            }
          />
        </Card>
      ) : items.length === 0 ? (
        <Card padding="none">
          <EmptyState
            icon={FolderOpen}
            tone="amber"
            title="No matching items"
            body="Try a different search, or show everything."
            action={
              <Button
                variant="secondary"
                onClick={() => {
                  setSearch("");
                  setCategory("all");
                }}
              >
                Show all
              </Button>
            }
          />
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {items.map((item) => (
            <Card key={item.id} padding="md">
              <div className="flex items-start justify-between">
                <div>
                  <p className="font-semibold">{item.title}</p>
                  {item.description && (
                    <p className="text-sm text-gray-600 mt-1">{item.description}</p>
                  )}
                  <div className="flex gap-2 mt-2">
                    <span className="text-xs px-2 py-1 bg-gray-100 rounded-full">{item.type}</span>
                    {item.category && (
                      <span className="text-xs px-2 py-1 bg-gray-100 rounded-full">{item.category}</span>
                    )}
                  </div>
                  <p className="text-xs text-gray-500 mt-2">
                    {(item.usageCount ?? 0) > 0
                      ? `On ${item.usageCount} trip${item.usageCount === 1 ? "" : "s"}`
                      : "Not on any trip yet"}
                  </p>
                </div>
                <div className="flex items-start gap-2">
                  <button
                    onClick={() => setEditingItem(item)}
                    className="text-gray-500 hover:text-gray-800 text-sm"
                  >
                    Edit
                  </button>
                  <button
                    onClick={() => requestDelete(item)}
                    className="inline-flex h-11 w-11 items-center justify-center text-red-500 hover:text-red-700"
                    aria-label="Delete item"
                  >
                    <Icon icon={X} size={16} />
                  </button>
                </div>
              </div>
              <Button
                variant="secondary"
                className="mt-3"
                onClick={() => void openTripPicker(item)}
              >
                Add to a trip
              </Button>
            </Card>
          ))}
        </div>
      )}

      {showAddModal && (
        <AddContentModal
          onClose={() => setShowAddModal(false)}
          onSaved={() => {
            setShowAddModal(false);
            fetchItems();
          }}
        />
      )}

      {editingItem && (
        <EditContentModal
          item={editingItem}
          onClose={() => setEditingItem(null)}
          onSaved={() => {
            setEditingItem(null);
            fetchItems();
          }}
        />
      )}

      {confirmDelete && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-lg p-6 max-w-md w-full">
            <h3 className="text-lg font-semibold mb-3">Remove from saved items?</h3>
            <p className="text-sm text-gray-700">
              This is on {confirmDelete.usageCount} trip
              {confirmDelete.usageCount === 1 ? "" : "s"}. Removing it takes it off those
              trips too.
            </p>
            <div className="flex gap-3 justify-end mt-5">
              <Button variant="secondary" onClick={() => setConfirmDelete(null)}>
                Keep it
              </Button>
              <Button onClick={() => void doDelete(confirmDelete)}>Remove it</Button>
            </div>
          </div>
        </div>
      )}

      {tripPicker && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-lg p-6 max-w-md w-full max-h-[90vh] overflow-y-auto">
            <h3 className="text-lg font-semibold mb-4">
              Add “{tripPicker.title}” to a trip
            </h3>
            {portals.length === 0 ? (
              <EmptyState
                size="sm"
                icon={Luggage}
                tone="amber"
                title="No trips yet"
                body="Create a portal first, then add this to it."
              />
            ) : (
              <div className="space-y-2">
                {portals.map((portal) => {
                  const already = (tripPicker.portalIds ?? []).includes(portal.id);
                  return (
                    <div
                      key={portal.id}
                      className="flex items-center gap-3 border border-gray-200 rounded-lg p-3"
                    >
                      <div className="flex-1 min-w-0">
                        <p className="font-medium truncate">{portal.name}</p>
                        {(portal.departureDate || portal.returnDate) && (
                          <p className="text-xs text-gray-500 mt-1">
                            {portal.departureDate ?? "—"} to {portal.returnDate ?? "—"}
                          </p>
                        )}
                      </div>
                      {already ? (
                        <span className="text-sm font-medium text-primary shrink-0">
                          Already on this trip
                        </span>
                      ) : (
                        <Button onClick={() => void attachToTrip(tripPicker, portal)}>
                          Add
                        </Button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
            <div className="flex justify-end mt-5">
              <Button variant="secondary" onClick={() => setTripPicker(null)}>
                Done
              </Button>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div className="fixed bottom-6 right-6 z-50">
          <div className="rounded-lg bg-gray-800 text-white px-4 py-3 flex items-center gap-3 shadow-lg">
            <span className="text-sm truncate max-w-xs">Removed “{toast.item.title}”</span>
            <button
              type="button"
              onClick={() => void undoDelete(toast.item)}
              className="text-sm font-semibold text-white underline shrink-0"
            >
              Undo
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
