"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import type {
  MobileLibraryPick,
  MobileWallItem,
} from "@/lib/mobile-api/portals";
import { compressImage } from "./imageCompress";
import { mutationFetch, trackMutation } from "@/lib/client/pending-mutations";
import { fetchWithUploadRetry } from "@/lib/client/upload-retry";

/**
 * Wall Content (phone). Hide/show is the everyday action; remove
 * comes with Undo; reorder is up/down buttons (drag fights scroll
 * in the TWA). Items come from the library or from "Add to wall"
 * uploads (photos, PDFs, text files made for this trip). Tapping an
 * item opens its sheet: how it appears (card vs full), hide/show,
 * remove, and title/description for trip-specific items. Notices
 * live on their own screen, linked from the top.
 */

const TYPE_LABEL: Record<string, string> = {
  pdf: "PDF",
  image: "Photo",
  text: "Text",
  itinerary: "Itinerary",
};

const ID_FILENAME_RE = /(passport|licen[cs]e|driver|health.?card|\bsin\b|\bid\b)/i;

/** Mirrors lib/mobile-api/wall-upload's titleFromFileName (client-safe copy). */
function titleFromFileName(fileName: string): string {
  const base = fileName.replace(/\.[^.]+$/, "");
  const cleaned = base.replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim();
  return cleaned || "Wall item";
}

function isPdfFile(file: File): boolean {
  return file.type === "application/pdf" || /\.pdf$/i.test(file.name);
}

interface UploadState {
  file: File;
  title: string;
  description: string;
  showDescription: boolean;
  displayMode: "card" | "full";
  idWarning: boolean;
  idempotencyKey: string;
}

export default function WallScreen({
  portalId,
  initialItems,
  initialLibrary,
  initialNoticeCount,
}: {
  portalId: number;
  initialItems: MobileWallItem[];
  initialLibrary: MobileLibraryPick[];
  initialNoticeCount: number;
}) {
  const [items, setItems] = useState<MobileWallItem[]>(initialItems);
  const [library, setLibrary] = useState<MobileLibraryPick[]>(initialLibrary);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerQ, setPickerQ] = useState("");
  const [upload, setUpload] = useState<UploadState | null>(null);
  const [itemSheet, setItemSheet] = useState<MobileWallItem | null>(null);
  const [sheetTitle, setSheetTitle] = useState("");
  const [sheetDescription, setSheetDescription] = useState("");
  const [sheetMode, setSheetMode] = useState<"card" | "full">("full");
  const [toast, setToast] = useState<{ tombstoneId: number; label: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // Back button closes whichever sheet is open (same pattern as the photo picker).
  useEffect(() => {
    if (!pickerOpen) return;
    const onPop = () => setPickerOpen(false);
    window.history.pushState({ wallPicker: true }, "");
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [pickerOpen]);

  useEffect(() => {
    if (!upload) return;
    const onPop = () => setUpload(null);
    window.history.pushState({ wallUpload: true }, "");
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [upload]);

  useEffect(() => {
    if (!itemSheet) return;
    const onPop = () => setItemSheet(null);
    window.history.pushState({ wallItem: true }, "");
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [itemSheet]);

  function closePicker() {
    if (window.history.state?.wallPicker) window.history.back();
    else setPickerOpen(false);
  }

  function closeUpload() {
    if (window.history.state?.wallUpload) window.history.back();
    else setUpload(null);
  }

  function closeItemSheet() {
    if (window.history.state?.wallItem) window.history.back();
    else setItemSheet(null);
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
      const res = await mutationFetch(`/api/m/portals/${portalId}/items/${item.id}`, {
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
      const res = await mutationFetch(`/api/m/portals/${portalId}/items/reorder`, {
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
      const res = await mutationFetch(`/api/m/portals/${portalId}/items/${item.id}`, {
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
      const res = await mutationFetch(`/api/m/undo/${tombstoneId}`, {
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
      const res = await mutationFetch(`/api/m/portals/${portalId}/items`, {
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

  // --- Add to wall upload ---

  function pickUploadFile(file: File) {
    setError(null);
    setUpload({
      file,
      title: titleFromFileName(file.name),
      description: "",
      showDescription: false,
      displayMode: isPdfFile(file) ? "card" : "full",
      idWarning: ID_FILENAME_RE.test(file.name),
      idempotencyKey: crypto.randomUUID(),
    });
  }

  async function submitUpload(acknowledgeNotId = false) {
    if (!upload) return;
    setBusy(true);
    setError(null);
    try {
      const prepared = await compressImage(upload.file);
      const form = new FormData();
      form.set("file", prepared);
      form.set("title", upload.title);
      if (upload.description.trim()) form.set("description", upload.description.trim());
      form.set("displayMode", upload.displayMode);
      if (acknowledgeNotId) form.set("acknowledgeNotId", "true");
      const res = await trackMutation(
        fetchWithUploadRetry(`/api/m/portals/${portalId}/items/upload`, {
          method: "POST",
          headers: { "Idempotency-Key": upload.idempotencyKey },
          body: form,
        })
      );
      const data = await res.json().catch(() => null);
      if (res.status === 201) {
        closeUpload();
        void refetch();
      } else if (data?.error?.code === "policy_blocked") {
        setUpload({ ...upload, idWarning: true });
      } else {
        setError(data?.error?.message ?? "Couldn't upload that. Try again.");
      }
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  // --- Item sheet ---

  function openItemSheet(item: MobileWallItem) {
    setError(null);
    setItemSheet(item);
    setSheetTitle(item.title);
    setSheetDescription(item.description ?? "");
    setSheetMode(item.displayMode);
  }

  async function saveItemSheet() {
    if (!itemSheet) return;
    setBusy(true);
    setError(null);
    try {
      const body: Record<string, unknown> = {};
      if (sheetMode !== itemSheet.displayMode) body.displayMode = sheetMode;
      if (itemSheet.sourceType === "portal_specific") {
        if (sheetTitle.trim() && sheetTitle.trim() !== itemSheet.title) {
          body.title = sheetTitle.trim();
        }
        if (sheetDescription.trim() !== (itemSheet.description ?? "")) {
          body.description = sheetDescription.trim() || null;
        }
      }
      if (Object.keys(body).length === 0) {
        closeItemSheet();
        return;
      }
      const res = await mutationFetch(`/api/m/portals/${portalId}/items/${itemSheet.id}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => null);
      if (res.ok) {
        closeItemSheet();
        void refetch();
      } else {
        setError(data?.error?.message ?? "Couldn't save. Try again.");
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
      <Link
        href={`/m/portals/${portalId}/notices`}
        className="flex items-center justify-between rounded-xl bg-white border border-gray-200 px-3 py-3 mb-3"
      >
        <span className="text-sm font-medium text-gray-900">
          📣 Notices
          {initialNoticeCount > 0 && (
            <span className="text-gray-500"> · {initialNoticeCount}</span>
          )}
        </span>
        <span className="text-gray-400" aria-hidden="true">→</span>
      </Link>

      <div className="flex gap-2 mb-4">
        <button
          type="button"
          onClick={() => setPickerOpen(true)}
          className="flex-1 rounded-lg bg-primary text-white text-sm font-medium py-3"
        >
          + Add from Library
        </button>
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          className="flex-1 rounded-lg border border-primary text-primary text-sm font-medium py-3"
        >
          + Add to wall
        </button>
      </div>
      <input
        ref={fileRef}
        type="file"
        accept="image/*,application/pdf,.txt,text/plain"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) pickUploadFile(f);
        }}
      />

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
          <button
            type="button"
            onClick={() => openItemSheet(item)}
            className="flex w-full items-start gap-3 text-left"
            aria-label={`Edit ${item.title}`}
          >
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
            <span className="flex-1 min-w-0">
              <span className="block text-sm font-medium text-gray-900 truncate">{item.title}</span>
              <span className="flex flex-wrap gap-1.5 mt-1">
                <span className="text-xs bg-gray-100 text-gray-600 rounded-full px-2 py-0.5">
                  {TYPE_LABEL[item.type] ?? item.type}
                </span>
                {item.category && (
                  <span className="text-xs bg-gray-100 text-gray-600 rounded-full px-2 py-0.5">
                    {item.category}
                  </span>
                )}
                <span className="text-xs bg-gray-100 text-gray-600 rounded-full px-2 py-0.5">
                  {item.displayMode === "card" ? "Card" : "Full"}
                </span>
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
              </span>
            </span>
          </button>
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

      {/* Add to wall upload sheet */}
      {upload && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/40"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-2xl max-h-[92vh] overflow-y-auto rounded-t-2xl bg-white p-4 pb-6 shadow-xl">
            <div className="flex items-center justify-between mb-3">
              <h2 className="font-semibold text-gray-900">Add to wall</h2>
              <button
                type="button"
                onClick={closeUpload}
                className="text-gray-500 text-xl leading-none px-2"
                aria-label="Close"
              >
                ×
              </button>
            </div>

            {error && (
              <p className="rounded-lg bg-red-50 border border-red-200 text-red-800 text-sm px-3 py-2 mb-3">
                {error}
              </p>
            )}

            <p className="text-sm text-gray-600 mb-3 truncate">📎 {upload.file.name}</p>

            {upload.idWarning ? (
              <div className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-3 mb-3">
                <p className="text-sm text-amber-900 mb-3">
                  This looks like an ID document. Everyone on this trip will see it on
                  the wall. If it isn&apos;t one, you can add it anyway.
                </p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void submitUpload(true)}
                    className="flex-1 rounded-lg bg-primary text-white text-sm font-medium py-2.5 disabled:opacity-50"
                  >
                    Add anyway
                  </button>
                  <button
                    type="button"
                    onClick={closeUpload}
                    className="flex-1 rounded-lg border border-gray-300 text-sm font-medium py-2.5"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <>
                <label className="block text-sm font-medium text-gray-700 mb-1" htmlFor="upload-title">
                  Title
                </label>
                <input
                  id="upload-title"
                  type="text"
                  value={upload.title}
                  onChange={(e) => setUpload({ ...upload, title: e.target.value })}
                  className="w-full rounded-lg border border-gray-300 px-3 py-2.5 mb-3"
                />

                <p className="text-sm font-medium text-gray-700 mb-1">How it appears</p>
                {isPdfFile(upload.file) ? (
                  <p className="text-sm text-gray-500 mb-3">
                    PDFs open in the document viewer — they always show as a card
                    travellers tap to open.
                  </p>
                ) : (
                  <div className="flex rounded-lg border border-gray-300 overflow-hidden mb-3" role="group" aria-label="How it appears">
                    <button
                      type="button"
                      onClick={() => setUpload({ ...upload, displayMode: "card" })}
                      aria-pressed={upload.displayMode === "card"}
                      className={`flex-1 px-3 py-2.5 text-sm font-medium ${
                        upload.displayMode === "card" ? "bg-primary text-white" : "bg-white text-gray-700"
                      }`}
                    >
                      Card — tap to open
                    </button>
                    <button
                      type="button"
                      onClick={() => setUpload({ ...upload, displayMode: "full" })}
                      aria-pressed={upload.displayMode === "full"}
                      className={`flex-1 px-3 py-2.5 text-sm font-medium ${
                        upload.displayMode === "full" ? "bg-primary text-white" : "bg-white text-gray-700"
                      }`}
                    >
                      Full — on the wall
                    </button>
                  </div>
                )}

                {upload.showDescription ? (
                  <>
                    <label className="block text-sm font-medium text-gray-700 mb-1" htmlFor="upload-desc">
                      Description
                    </label>
                    <textarea
                      id="upload-desc"
                      value={upload.description}
                      onChange={(e) => setUpload({ ...upload, description: e.target.value })}
                      rows={2}
                      className="w-full rounded-lg border border-gray-300 px-3 py-2.5 mb-3"
                    />
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => setUpload({ ...upload, showDescription: true })}
                    className="text-sm font-medium text-primary mb-3"
                  >
                    + Add a description
                  </button>
                )}

                <button
                  type="button"
                  disabled={busy || !upload.title.trim()}
                  onClick={() => void submitUpload()}
                  className="w-full rounded-lg bg-primary text-white font-medium py-3 disabled:opacity-50"
                >
                  {busy ? "Uploading…" : "Add to wall"}
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {/* Item sheet */}
      {itemSheet && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/40"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-2xl max-h-[92vh] overflow-y-auto rounded-t-2xl bg-white p-4 pb-6 shadow-xl">
            <div className="flex items-center justify-between mb-3">
              <h2 className="font-semibold text-gray-900 truncate">{itemSheet.title}</h2>
              <button
                type="button"
                onClick={closeItemSheet}
                className="text-gray-500 text-xl leading-none px-2 shrink-0"
                aria-label="Close"
              >
                ×
              </button>
            </div>

            {error && (
              <p className="rounded-lg bg-red-50 border border-red-200 text-red-800 text-sm px-3 py-2 mb-3">
                {error}
              </p>
            )}

            {itemSheet.sourceType === "portal_specific" && (
              <>
                <label className="block text-sm font-medium text-gray-700 mb-1" htmlFor="item-title">
                  Title
                </label>
                <input
                  id="item-title"
                  type="text"
                  value={sheetTitle}
                  onChange={(e) => setSheetTitle(e.target.value)}
                  className="w-full rounded-lg border border-gray-300 px-3 py-2.5 mb-3"
                />
                <label className="block text-sm font-medium text-gray-700 mb-1" htmlFor="item-desc">
                  Description
                </label>
                <textarea
                  id="item-desc"
                  value={sheetDescription}
                  onChange={(e) => setSheetDescription(e.target.value)}
                  rows={2}
                  className="w-full rounded-lg border border-gray-300 px-3 py-2.5 mb-3"
                />
              </>
            )}

            <p className="text-sm font-medium text-gray-700 mb-1">How it appears</p>
            {itemSheet.canBeFull ? (
              <div className="flex rounded-lg border border-gray-300 overflow-hidden mb-3" role="group" aria-label="How it appears">
                <button
                  type="button"
                  onClick={() => setSheetMode("card")}
                  aria-pressed={sheetMode === "card"}
                  className={`flex-1 px-3 py-2.5 text-sm font-medium ${
                    sheetMode === "card" ? "bg-primary text-white" : "bg-white text-gray-700"
                  }`}
                >
                  Card — tap to open
                </button>
                <button
                  type="button"
                  onClick={() => setSheetMode("full")}
                  aria-pressed={sheetMode === "full"}
                  className={`flex-1 px-3 py-2.5 text-sm font-medium ${
                    sheetMode === "full" ? "bg-primary text-white" : "bg-white text-gray-700"
                  }`}
                >
                  Full — on the wall
                </button>
              </div>
            ) : (
              <p className="text-sm text-gray-500 mb-3">
                {itemSheet.type === "pdf"
                  ? "PDFs open in the document viewer — they always show as a card travellers tap to open."
                  : "Itineraries always show as a card travellers tap to open."}
              </p>
            )}

            <button
              type="button"
              disabled={busy}
              onClick={() => void saveItemSheet()}
              className="w-full rounded-lg bg-primary text-white font-medium py-3 mb-2 disabled:opacity-50"
            >
              {busy ? "Saving…" : "Save"}
            </button>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  void toggleVisible(itemSheet);
                  closeItemSheet();
                }}
                className="flex-1 rounded-lg border border-gray-300 text-sm font-medium py-2.5"
              >
                {itemSheet.isVisible ? "👁 Hide from wall" : "👁 Show on wall"}
              </button>
              <button
                type="button"
                onClick={() => {
                  void remove(itemSheet);
                  closeItemSheet();
                }}
                className="flex-1 rounded-lg border border-red-200 text-red-600 text-sm font-medium py-2.5"
              >
                Remove
              </button>
            </div>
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
