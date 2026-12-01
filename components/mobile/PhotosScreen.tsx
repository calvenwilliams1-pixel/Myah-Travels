"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { Eye, EyeOff, Image as ImageIcon, ImagePlus, Search, X } from "lucide-react";
import {
  PHOTO_CATEGORIES,
  photoUrl,
  photoVariantPath,
  type PhotoCategory,
} from "@/lib/itinerary-photos-shared";
import type { LibraryPhotoItem, LibraryPhotoList } from "@/lib/media";
import type { MobileMediaDetail } from "@/lib/mobile-api/media";
import { mutationFetch } from "@/lib/client/pending-mutations";
import { fetchWithUploadRetry } from "@/lib/client/upload-retry";
import { useToast } from "@/components/ui/toast/ToastProvider";
import { EmptyState } from "@/components/ui/EmptyState";

/**
 * Photos (phone): every saved trip/post photo in one grid.
 * Tap a photo to label it, move it to a group, or hide it from
 * the pickers. Hiding never touches trips or posts already
 * using the photo — the file and references keep working.
 * Hidden photos stay recoverable from the Hidden view.
 */

const UNDO_MS = 8000; // house undo-toast timing
const INPUT =
  "w-full rounded-ui border border-ui-border-strong px-3 py-2.5 font-sans text-base text-ui-text bg-surface focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary";

type View = "main" | "hidden";

interface SheetState {
  detail: MobileMediaDetail;
  labelDraft: string;
  labelError: string | null;
  /** Live reference count from GET /api/m/media/[id]; null = loading. */
  usageCount: number | null;
  /**
   * Just uploaded via "Add photo" (v1.2): group chips render
   * unset until she taps one, even though the stored default
   * group is already "other".
   */
  freshUpload: boolean;
}

async function patchPhoto(
  id: number,
  body: Record<string, unknown>
): Promise<
  | { ok: true; media: MobileMediaDetail }
  | { ok: false; message: string; fields?: Record<string, string> }
> {
  let res: Response;
  try {
    res = await mutationFetch(`/api/m/media/${id}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": crypto.randomUUID(),
      },
      body: JSON.stringify(body),
    });
  } catch {
    return { ok: false, message: "Couldn't save. Check your connection and try again." };
  }
  const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (res.ok && data?.media) {
    return { ok: true, media: data.media as MobileMediaDetail };
  }
  const error = data?.error as
    | { message?: string; fields?: Record<string, string> }
    | undefined;
  return {
    ok: false,
    message: error?.message ?? "Couldn't save. Please try again.",
    fields: error?.fields,
  };
}

function detailFromItem(item: LibraryPhotoItem, hidden: boolean): MobileMediaDetail {
  return {
    id: item.id,
    path: item.path,
    thumbPath: item.thumbPath,
    previewPath: photoVariantPath(item.path),
    alt: item.alt,
    label: item.label,
    category: item.category,
    hidden,
    uploadedAt: null,
    fileName: null,
  };
}

export default function PhotosScreen({ initial }: { initial: LibraryPhotoList }) {
  const { showToast } = useToast();
  const [view, setView] = useState<View>("main");
  const [items, setItems] = useState<LibraryPhotoItem[]>(initial.items);
  const [categories, setCategories] = useState(initial.categories);
  const [nextCursor, setNextCursor] = useState<number | null>(initial.nextCursor);
  const [hiddenTotal, setHiddenTotal] = useState(initial.hiddenTotal);
  const [category, setCategory] = useState<PhotoCategory | "all">("all");
  const [q, setQ] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sheet, setSheet] = useState<SheetState | null>(null);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const fetchList = useCallback(
    async (
      params: { category: string; q: string; cursor: number | null; hidden: boolean },
      append: boolean
    ) => {
      if (abortRef.current) abortRef.current.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      if (append) setLoadingMore(true);
      else setLoading(true);
      setError(null);
      try {
        const url = new URL("/api/m/media", window.location.origin);
        url.searchParams.set("category", params.category);
        if (params.q) url.searchParams.set("q", params.q);
        url.searchParams.set("limit", "24");
        if (params.cursor != null) url.searchParams.set("cursor", String(params.cursor));
        if (params.hidden) url.searchParams.set("hidden", "1");
        const res = await fetch(url.toString(), { signal: ctrl.signal });
        if (!res.ok) {
          setError("Couldn't load your photos. Please try again.");
          return;
        }
        const data = (await res.json()) as LibraryPhotoList;
        if (!params.hidden) setCategories(data.categories ?? []);
        setHiddenTotal(data.hiddenTotal ?? 0);
        setItems((prev) => {
          if (!append) return data.items ?? [];
          const seen = new Set(prev.map((i) => i.id));
          return [...prev, ...(data.items ?? []).filter((i) => !seen.has(i.id))];
        });
        setNextCursor(data.nextCursor ?? null);
      } catch (e) {
        if ((e as Error).name === "AbortError") return;
        setError("Couldn't load your photos. Check your connection and try again.");
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    []
  );

  useEffect(() => {
    return () => {
      if (abortRef.current) abortRef.current.abort();
      if (searchTimer.current) clearTimeout(searchTimer.current);
    };
  }, []);

  // Back button closes the sheet first (house sheet pattern).
  useEffect(() => {
    if (!sheet) return;
    const onPop = () => setSheet(null);
    window.history.pushState({ photoSheet: true }, "");
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [sheet]);

  function closeSheet() {
    if (window.history.state?.photoSheet) window.history.back();
    else setSheet(null);
  }

  function openSheet(item: LibraryPhotoItem) {
    setSheet({
      detail: detailFromItem(item, view === "hidden"),
      labelDraft: item.label ?? "",
      labelError: null,
      usageCount: null,
      freshUpload: false,
    });
    // Usage line (v1.1): how many live places still show this
    // photo. Best-effort — the sheet works without it.
    void (async () => {
      try {
        const res = await fetch(`/api/m/media/${item.id}`);
        if (!res.ok) return;
        const data = (await res.json().catch(() => null)) as {
          usage?: { count?: number };
        } | null;
        const count = data?.usage?.count;
        if (typeof count !== "number") return;
        setSheet((prev) =>
          prev && prev.detail.id === item.id ? { ...prev, usageCount: count } : prev
        );
      } catch {
        /* offline — leave the line out */
      }
    })();
  }

  function chooseCategory(next: PhotoCategory | "all") {
    setCategory(next);
    void fetchList({ category: next, q, cursor: null, hidden: false }, false);
  }

  function onSearchChange(value: string) {
    setQ(value);
    if (searchTimer.current) clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(() => {
      void fetchList({ category, q: value, cursor: null, hidden: false }, false);
    }, 300);
  }

  function switchView(next: View) {
    setView(next);
    setSheet(null);
    void fetchList(
      { category: "all", q: "", cursor: null, hidden: next === "hidden" },
      false
    );
    if (next === "main") {
      setCategory("all");
      setQ("");
      setSearchOpen(false);
    }
  }

  function applyDetail(media: MobileMediaDetail) {
    setSheet((prev) =>
      prev && prev.detail.id === media.id
        ? { ...prev, detail: media, labelDraft: media.label ?? "" }
        : prev
    );
    setItems((prev) =>
      prev.map((i) =>
        i.id === media.id
          ? { ...i, alt: media.alt, label: media.label, category: media.category }
          : i
      )
    );
  }

  async function saveLabel() {
    if (!sheet || busy) return;
    const next = sheet.labelDraft.trim();
    const current = sheet.detail.label ?? "";
    if (next === current) return;
    setBusy(true);
    const outcome = await patchPhoto(sheet.detail.id, {
      caption: next === "" ? null : next,
    });
    setBusy(false);
    if (outcome.ok) {
      applyDetail(outcome.media);
    } else {
      setSheet((prev) =>
        prev
          ? { ...prev, labelError: outcome.fields?.caption ?? outcome.message }
          : prev
      );
    }
  }

  async function saveCategory(next: PhotoCategory) {
    if (!sheet || busy) return;
    if (next === sheet.detail.category) {
      // Fresh upload: tapping the stored group just confirms it.
      if (sheet.freshUpload) {
        setSheet((prev) => (prev ? { ...prev, freshUpload: false } : prev));
      }
      return;
    }
    setBusy(true);
    const outcome = await patchPhoto(sheet.detail.id, { category: next });
    setBusy(false);
    if (outcome.ok) {
      applyDetail(outcome.media);
      setSheet((prev) => (prev ? { ...prev, freshUpload: false } : prev));
      // The grid filter may no longer include this photo.
      if (view === "main" && category !== "all" && next !== category) {
        setItems((prev) => prev.filter((i) => i.id !== outcome.media.id));
      }
    } else {
      showToast(outcome.message, { variant: "error" });
    }
  }

  /**
   * "Add photo" (v1.2): one file at a time through pipeline A
   * (no kind, no category — she files it in the sheet that opens
   * on the new photo, chips unset). Upload-retry helper so a
   * sleeping phone resumes instead of losing the photo.
   */
  async function onPickFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = ""; // same file can be picked again
    if (!file || uploading) return;
    setUploading(true);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetchWithUploadRetry("/api/m/itinerary-photos", {
        method: "POST",
        headers: { "Idempotency-Key": crypto.randomUUID() },
        body: form,
      });
      const data = (await res.json().catch(() => null)) as Record<
        string,
        unknown
      > | null;
      if (!res.ok || typeof data?.id !== "number") {
        const message =
          (data?.error as { message?: string } | undefined)?.message ??
          "Couldn't add that photo. Please try again.";
        showToast(message, { variant: "error" });
        return;
      }
      const newId = data.id;
      // Authoritative detail + usage for the sheet.
      let detail: MobileMediaDetail | null = null;
      let usageCount: number | null = null;
      try {
        const detailRes = await fetch(`/api/m/media/${newId}`);
        if (detailRes.ok) {
          const payload = (await detailRes.json().catch(() => null)) as {
            media?: MobileMediaDetail;
            usage?: { count?: number };
          } | null;
          detail = payload?.media ?? null;
          usageCount =
            typeof payload?.usage?.count === "number" ? payload.usage.count : null;
        }
      } catch {
        /* fall through to the minimal detail below */
      }
      if (!detail && typeof data.path === "string") {
        detail = {
          id: newId,
          path: data.path,
          thumbPath: data.path.replace(/\.webp$/, "-320.webp"),
          previewPath: photoVariantPath(data.path),
          alt: null,
          label: null,
          category: "other",
          hidden: false,
          uploadedAt: null,
          fileName: file.name,
        };
      }
      void fetchList({ category, q, cursor: null, hidden: false }, false);
      if (detail) {
        setSheet({
          detail,
          labelDraft: detail.label ?? "",
          labelError: null,
          usageCount,
          freshUpload: true,
        });
      } else {
        showToast("Photo added.", { variant: "success" });
      }
    } catch {
      showToast("Couldn't add that photo. Check your connection and try again.", {
        variant: "error",
      });
    } finally {
      setUploading(false);
    }
  }

  async function setHidden(hidden: boolean) {
    if (!sheet || busy) return;
    const id = sheet.detail.id;
    setBusy(true);
    const outcome = await patchPhoto(id, { hidden });
    setBusy(false);
    if (!outcome.ok) {
      showToast(outcome.message, { variant: "error" });
      return;
    }
    closeSheet();
    setItems((prev) => prev.filter((i) => i.id !== id));
    setHiddenTotal((n) => Math.max(0, n + (hidden ? 1 : -1)));
    showToast(hidden ? "Photo hidden." : "Photo put back.", {
      variant: "success",
      duration: UNDO_MS,
      actions: [
        {
          label: "Undo",
          onClick: () => {
            void (async () => {
              const undone = await patchPhoto(id, { hidden: !hidden });
              if (undone.ok) {
                setHiddenTotal((n) => Math.max(0, n + (hidden ? -1 : 1)));
                void fetchList(
                  {
                    category,
                    q,
                    cursor: null,
                    hidden: view === "hidden",
                  },
                  false
                );
              }
            })();
          },
        },
      ],
    });
    if (!hidden && view === "hidden" && hiddenTotal - 1 <= 0) {
      switchView("main");
    }
  }

  const isHiddenView = view === "hidden";

  return (
    <div>
      {isHiddenView ? (
        <div className="mb-3">
          <button
            type="button"
            onClick={() => switchView("main")}
            className="font-sans text-sm font-medium text-[var(--color-primary-text)] hover:underline min-h-[44px] inline-flex items-center"
          >
            ← All photos
          </button>
          <p className="text-sm text-ui-muted">
            Hidden photos don&apos;t show in photo pickers. Put one back to use it
            again.
          </p>
        </div>
      ) : (
        <>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            aria-label="Choose a photo to add"
            onChange={(e) => void onPickFile(e)}
          />
          <button
            type="button"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
            className="w-full mb-3 rounded-ui bg-primary text-[var(--color-on-primary)] text-sm font-medium font-sans min-h-11 inline-flex items-center justify-center gap-2 transition duration-100 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 disabled:opacity-50"
          >
            <ImagePlus size={18} aria-hidden="true" />
            {uploading ? "Adding…" : "Add photo"}
          </button>

          <div className="flex items-center justify-between mb-2">
            <div className="flex gap-2 overflow-x-auto pb-1 -mx-1 px-1 flex-1">
              <button
                type="button"
                onClick={() => chooseCategory("all")}
                aria-pressed={category === "all"}
                className={`shrink-0 rounded-full border px-3 py-1.5 text-sm font-medium font-sans ${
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
                  aria-pressed={category === c.slug}
                  className={`shrink-0 rounded-full border px-3 py-1.5 text-sm font-medium font-sans ${
                    category === c.slug
                      ? "bg-primary text-[var(--color-on-primary)] border-primary"
                      : "bg-surface text-ui-text border-ui-border-strong"
                  }`}
                >
                  {c.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              aria-label="Search photos"
              aria-pressed={searchOpen}
              onClick={() => setSearchOpen((v) => !v)}
              className="shrink-0 ml-2 flex h-11 w-11 items-center justify-center rounded-ui text-ui-muted hover:text-ui-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <Search size={20} aria-hidden="true" />
            </button>
          </div>

          {searchOpen && (
            <input
              type="search"
              value={q}
              autoFocus
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Search by label or file name"
              className={`${INPUT} mb-3`}
            />
          )}

          {hiddenTotal > 0 && (
            <div className="mb-3 text-right">
              <button
                type="button"
                onClick={() => switchView("hidden")}
                className="font-sans text-sm font-medium text-[var(--color-primary-text)] hover:underline min-h-[44px] inline-flex items-center"
              >
                Hidden ({hiddenTotal})
              </button>
            </div>
          )}
        </>
      )}

      {error && <p className="text-danger text-sm mb-2">{error}</p>}

      {loading ? (
        <p className="text-sm text-ui-muted py-8 text-center">Loading photos…</p>
      ) : items.length === 0 ? (
        isHiddenView ? (
          <EmptyState
            icon={EyeOff}
            title="Nothing hidden"
            body="Photos you hide will wait here until you put them back."
          />
        ) : q ? (
          <p className="text-sm text-ui-muted py-8 text-center">
            No photos match that search.
          </p>
        ) : (
          <EmptyState
            icon={ImageIcon}
            title="No photos yet"
            body="Tap Add photo to put one here. Photos from trips and posts show up here too."
          />
        )
      ) : (
        <>
          <div className="grid grid-cols-3 gap-2">
            {items.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => openSheet(item)}
                className="text-left group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-ui"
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
                  <span className="block text-xs text-ui-muted truncate mt-1">
                    {item.label}
                  </span>
                )}
              </button>
            ))}
          </div>
          {nextCursor != null && (
            <button
              type="button"
              disabled={loadingMore}
              onClick={() =>
                void fetchList(
                  { category, q, cursor: nextCursor, hidden: isHiddenView },
                  true
                )
              }
              className="w-full mt-3 py-2 text-sm font-sans border border-ui-border-strong rounded-ui text-ui-muted hover:border-primary hover:text-primary disabled:opacity-50 min-h-11"
            >
              {loadingMore ? "Loading…" : "Show more"}
            </button>
          )}
        </>
      )}

      {sheet && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/40"
          role="dialog"
          aria-modal="true"
          aria-label="Photo details"
          onClick={closeSheet}
        >
          <div
            className="w-full max-w-2xl max-h-[92vh] overflow-y-auto rounded-t-2xl bg-surface p-4 pb-6 shadow-sheet"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-3">
              <h3 className="font-sans font-semibold text-ui-text">Photo</h3>
              <button
                type="button"
                aria-label="Close"
                onClick={closeSheet}
                className="flex h-11 w-11 items-center justify-center rounded-ui text-ui-muted hover:text-ui-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                <X size={20} aria-hidden="true" />
              </button>
            </div>

            {/* eslint-disable-next-line @next/next/no-img-element -- pre-sized photo variant */}
            <img
              src={photoUrl(sheet.detail.previewPath)}
              alt={sheet.detail.alt ?? ""}
              className="w-full max-h-[40vh] object-contain rounded-ui border border-ui-border bg-black/[0.03] mb-4"
            />

            <label
              htmlFor="photo-label"
              className="block font-sans text-sm font-medium text-ui-text mb-1"
            >
              Label
            </label>
            <input
              id="photo-label"
              type="text"
              value={sheet.labelDraft}
              disabled={busy}
              onChange={(e) =>
                setSheet((prev) =>
                  prev ? { ...prev, labelDraft: e.target.value, labelError: null } : prev
                )
              }
              onBlur={() => void saveLabel()}
              onKeyDown={(e) => {
                if (e.key === "Enter") (e.target as HTMLInputElement).blur();
              }}
              placeholder="e.g. Hotel Niwa Tokyo"
              className={INPUT}
            />
            {sheet.labelError ? (
              <p className="text-danger text-sm mt-1">{sheet.labelError}</p>
            ) : (
              <p className="text-xs text-ui-muted mt-1 mb-4">
                Helps you find this photo later.
              </p>
            )}

            <p className="font-sans text-sm font-medium text-ui-text mb-1">Group</p>
            <div className="flex flex-wrap gap-1.5 mb-5" role="group" aria-label="Group">
              {PHOTO_CATEGORIES.map((c) => {
                const selected =
                  !sheet.freshUpload && sheet.detail.category === c.slug;
                return (
                  <button
                    key={c.slug}
                    type="button"
                    disabled={busy}
                    aria-pressed={selected}
                    onClick={() => void saveCategory(c.slug)}
                    className={`rounded-full px-3 min-h-11 font-sans text-sm font-medium transition duration-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50 ${
                      selected
                        ? "bg-primary text-[var(--color-on-primary)]"
                        : "border border-ui-border-strong bg-surface text-ui-text"
                    }`}
                  >
                    {c.label}
                  </button>
                );
              })}
            </div>

            {sheet.usageCount !== null && (
              <p className="text-sm text-ui-muted mb-3">
                {sheet.usageCount === 0
                  ? "Not used yet."
                  : `Used in ${sheet.usageCount} ${
                      sheet.usageCount === 1 ? "place" : "places"
                    }${sheet.detail.hidden ? "." : " — hiding only removes it from pickers."}`}
              </p>
            )}

            {sheet.detail.hidden ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => void setHidden(false)}
                className="w-full rounded-ui bg-primary text-[var(--color-on-primary)] text-sm font-medium font-sans min-h-11 inline-flex items-center justify-center gap-2 transition duration-100 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 disabled:opacity-50"
              >
                <Eye size={18} aria-hidden="true" />
                Put back
              </button>
            ) : (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void setHidden(true)}
                  className="w-full rounded-ui border border-ui-border-strong bg-surface text-ui-text text-sm font-medium font-sans min-h-11 inline-flex items-center justify-center gap-2 transition duration-100 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 disabled:opacity-50"
                >
                  <EyeOff size={18} aria-hidden="true" />
                  Hide photo
                </button>
                <p className="text-xs text-ui-muted mt-2 text-center">
                  Hiding takes it out of photo pickers. Trips and posts already
                  using it keep showing it.
                </p>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
