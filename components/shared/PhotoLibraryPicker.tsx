"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { Search, X } from "lucide-react";
import { photoUrl, type PhotoCategory } from "@/lib/itinerary-photos-shared";

/**
 * "Choose saved photo" picker for the itinerary photo library.
 * Desktop: modal dialog. Phone (/m): bottom sheet above the editor
 * sheet (z-60), with a pushed history state so Android back closes
 * the picker first. Tap a photo = pick immediately (no confirm).
 */

export interface LibraryPhotoItem {
  id: number;
  path: string;
  thumbPath: string;
  alt: string | null;
  category: PhotoCategory;
  label: string | null;
}

interface LibraryResponse {
  items: LibraryPhotoItem[];
  nextCursor: number | null;
  categories: { slug: PhotoCategory; label: string; count: number }[];
  total: number;
  propertyItems: LibraryPhotoItem[];
}

interface PhotoLibraryPickerProps {
  open: boolean;
  onClose: () => void;
  onPick: (path: string, alt: string | null) => void;
  /** List endpoint base, e.g. "/api/media?scope=itinerary" or "/api/m/media". */
  listUrl: string;
  /** Chip pre-selected from the editor context. */
  initialCategory?: PhotoCategory | "all";
  /** Stay editors: show "Used before for this property" matches. */
  propertyName?: string;
  variant?: "desktop" | "mobile";
  /** Stacking for the mobile sheet (default above editor sheets). */
  zClass?: string;
}

export default function PhotoLibraryPicker({
  open,
  onClose,
  onPick,
  listUrl,
  initialCategory = "all",
  propertyName,
  variant = "desktop",
  zClass = "z-[60]",
}: PhotoLibraryPickerProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [category, setCategory] = useState<PhotoCategory | "all">(initialCategory);
  const [q, setQ] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [items, setItems] = useState<LibraryPhotoItem[]>([]);
  const [propertyItems, setPropertyItems] = useState<LibraryPhotoItem[]>([]);
  const [categories, setCategories] = useState<LibraryResponse["categories"]>([]);
  const [nextCursor, setNextCursor] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchPage = useCallback(
    async (params: { category: string; q: string; cursor: number | null }, append: boolean) => {
      if (abortRef.current) abortRef.current.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      if (append) setLoadingMore(true);
      else setLoading(true);
      setError(null);
      try {
        const url = new URL(listUrl, window.location.origin);
        url.searchParams.set("category", params.category);
        if (params.q) url.searchParams.set("q", params.q);
        url.searchParams.set("limit", "24");
        if (params.cursor != null) url.searchParams.set("cursor", String(params.cursor));
        if (propertyName) url.searchParams.set("property", propertyName);
        const res = await fetch(url.toString(), { signal: ctrl.signal });
        if (!res.ok) {
          setError("Couldn't load saved photos. Please try again.");
          return;
        }
        const data = (await res.json()) as LibraryResponse;
        setCategories(data.categories ?? []);
        if (!append) setPropertyItems(data.propertyItems ?? []);
        setItems((prev) => {
          if (!append) return data.items ?? [];
          const seen = new Set(prev.map((i) => i.id));
          return [...prev, ...(data.items ?? []).filter((i) => !seen.has(i.id))];
        });
        setNextCursor(data.nextCursor ?? null);
      } catch (e) {
        if ((e as Error).name === "AbortError") return;
        setError("Couldn't load saved photos. Check your connection and try again.");
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [listUrl, propertyName]
  );

  // (Re)load whenever the picker opens.
  useEffect(() => {
    if (!open) return;
    setCategory(initialCategory);
    setQ("");
    setSearchOpen(false);
    void fetchPage({ category: initialCategory, q: "", cursor: null }, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Desktop <dialog> plumbing.
  useEffect(() => {
    if (variant !== "desktop") return;
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (open && !dlg.open) dlg.showModal();
    if (!open && dlg.open) dlg.close();
    const handleClose = () => onClose();
    dlg.addEventListener("close", handleClose);
    return () => dlg.removeEventListener("close", handleClose);
  }, [open, variant, onClose]);

  // Phone: Android back closes the picker before the editor sheet.
  useEffect(() => {
    if (variant !== "mobile" || !open) return;
    window.history.pushState({ photoPicker: true }, "");
    const onPop = () => onClose();
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [open, variant, onClose]);

  useEffect(() => {
    return () => {
      if (abortRef.current) abortRef.current.abort();
      if (searchTimer.current) clearTimeout(searchTimer.current);
    };
  }, []);

  function requestClose() {
    if (variant === "mobile") {
      // Pop our pushed state; the popstate handler calls onClose.
      window.history.back();
    } else {
      onClose();
    }
  }

  function pick(item: LibraryPhotoItem) {
    onPick(item.path, item.alt);
    requestClose();
  }

  function chooseCategory(next: PhotoCategory | "all") {
    setCategory(next);
    void fetchPage({ category: next, q, cursor: null }, false);
  }

  function onSearchChange(value: string) {
    setQ(value);
    if (searchTimer.current) clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(() => {
      void fetchPage({ category, q: value, cursor: null }, false);
    }, 300);
  }

  const showPropertyRow =
    propertyItems.length > 0 && !q && (category === "all" || category === "stays");

  const body = (
    <div className="flex flex-col min-h-0">
      <div className="flex items-center justify-between mb-3">
        <h3 className="font-semibold text-ui-text">Choose a saved photo</h3>
        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-label="Search saved photos"
            onClick={() => setSearchOpen((v) => !v)}
            className="flex h-11 w-11 items-center justify-center rounded-ui text-ui-muted"
          >
            <Search size={20} strokeWidth={1.75} aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label="Close"
            onClick={requestClose}
            className="flex h-11 w-11 items-center justify-center rounded-ui text-ui-muted"
          >
            <X size={20} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>
      </div>

      {searchOpen && (
        <input
          type="search"
          value={q}
          autoFocus
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder="Search by hotel or place name"
          className="h-[52px] w-full rounded-ui border border-ui-border-input bg-surface px-4 font-sans text-ui-body text-ui-text placeholder:text-ui-subtle focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary mb-3"
        />
      )}

      <div className="flex gap-2 overflow-x-auto pb-2 mb-2 -mx-1 px-1">
        <button
          type="button"
          onClick={() => chooseCategory("all")}
          className={`shrink-0 rounded-full border px-3 py-1.5 text-sm font-medium ${
            category === "all"
              ? "bg-primary text-[var(--color-on-primary)] border-primary"
              : "bg-surface text-ui-text border-ui-border-strong"
          }`}
        >
          All
        </button>
        {categories.map((c) => (
          <button
            key={c.slug}
            type="button"
            onClick={() => chooseCategory(c.slug)}
            className={`shrink-0 rounded-full border px-3 py-1.5 text-sm font-medium ${
              category === c.slug
                ? "bg-primary text-[var(--color-on-primary)] border-primary"
                : "bg-surface text-ui-text border-ui-border-strong"
            }`}
          >
            {c.label}
          </button>
        ))}
      </div>

      <div className="overflow-y-auto min-h-0">
        {error && <p className="text-danger text-sm mb-2">{error}</p>}
        {loading ? (
          <p className="text-sm text-ui-muted py-8 text-center">Loading photos…</p>
        ) : items.length === 0 && !showPropertyRow ? (
          <p className="text-sm text-ui-muted py-8 text-center">
            {q ? "No photos match that search." : "No saved photos yet."}
          </p>
        ) : (
          <>
            {showPropertyRow && (
              <div className="mb-4">
                <p className="text-sm font-medium text-ui-text mb-2">
                  Used before for this property
                </p>
                <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                  {propertyItems.map((item) => (
                    <ThumbButton key={`p-${item.id}`} item={item} onPick={pick} />
                  ))}
                </div>
              </div>
            )}
            <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
              {items.map((item) => (
                <ThumbButton key={item.id} item={item} onPick={pick} />
              ))}
            </div>
            {nextCursor != null && (
              <button
                type="button"
                disabled={loadingMore}
                onClick={() =>
                  void fetchPage({ category, q, cursor: nextCursor }, true)
                }
                className="w-full mt-3 py-2 text-sm border border-ui-border-strong rounded-ui text-ui-muted hover:border-primary hover:text-primary disabled:opacity-50"
              >
                {loadingMore ? "Loading…" : "Show more"}
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );

  if (!open) return null;

  if (variant === "mobile") {
    return (
      <div
        className={`fixed inset-0 ${zClass} flex items-end justify-center bg-black/[0.36] animate-fade-in`}
        role="dialog"
        aria-modal="true"
        onClick={requestClose}
      >
        <div
          className="w-full max-w-2xl h-[85dvh] rounded-t-ui-sheet bg-surface p-4 pb-6 shadow-sheet flex flex-col animate-sheet-up"
          onClick={(e) => e.stopPropagation()}
        >
          {body}
        </div>
      </div>
    );
  }

  return (
    <dialog
      ref={dialogRef}
      className="w-[min(48rem,calc(100vw-2rem))] rounded-2xl p-5 backdrop:bg-black/40"
    >
      <div className="max-h-[80vh] flex flex-col">{body}</div>
    </dialog>
  );
}

function ThumbButton({
  item,
  onPick,
}: {
  item: LibraryPhotoItem;
  onPick: (item: LibraryPhotoItem) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onPick(item)}
      className="text-left group"
      title={item.label ?? undefined}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- pre-sized library thumb */}
      <img
        src={photoUrl(item.thumbPath)}
        alt={item.alt ?? ""}
        loading="lazy"
        decoding="async"
        className="w-full aspect-square object-cover rounded-ui border border-ui-border group-hover:border-primary"
      />
      {item.label && (
        <span className="block text-xs text-ui-muted truncate mt-1">{item.label}</span>
      )}
    </button>
  );
}
