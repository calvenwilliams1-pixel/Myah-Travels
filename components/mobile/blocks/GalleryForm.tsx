"use client";

// Gallery sheet form: thumbnail grid, add via upload or library,
// Move earlier/later per tile, remove with a 6s in-sheet undo.
// Per-photo captions are preserved but not edited (v1). Uploads
// use the resume-aware retry helper; Done is disabled (via
// onBusyChange) while any upload is in flight so a pending photo
// can never leak into the patch.

import React, { useRef, useState } from "react";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import PhotoLibraryPicker from "@/components/shared/PhotoLibraryPicker";
import { downscaleImageFile } from "@/lib/client/downscale-image";
import { fetchWithUploadRetry } from "@/lib/client/upload-retry";
import { photoUrl } from "@/lib/itinerary-photos-shared";
import { BLOCK_LIMITS } from "@/lib/blocks/limits";
import { Icon } from "@/components/ui/Icon";

interface GalleryItem {
  url: string;
  caption?: string;
  [key: string]: unknown;
}

export default function GalleryForm({
  data,
  onChange,
  onBusyChange,
}: {
  data: Record<string, unknown>;
  onChange: (next: Record<string, unknown>) => void;
  onBusyChange?: (busy: boolean) => void;
}) {
  const images: GalleryItem[] = Array.isArray(data.images)
    ? (data.images as GalleryItem[])
    : [];
  const [pickerOpen, setPickerOpen] = useState(false);
  const [uploading, setUploading] = useState(0);
  const [failedFile, setFailedFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [removed, setRemoved] = useState<{ item: GalleryItem; index: number } | null>(null);
  const removedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const atCap = images.length >= BLOCK_LIMITS.gallery.uiPhotos;
  const set = (next: GalleryItem[]) => onChange({ ...data, images: next });

  const setBusyCount = (n: number) => {
    setUploading(n);
    onBusyChange?.(n > 0);
  };

  const move = (i: number, dir: -1 | 1) => {
    const j = i + dir;
    if (j < 0 || j >= images.length) return;
    const next = [...images];
    [next[i], next[j]] = [next[j], next[i]];
    set(next);
  };

  const removeAt = (i: number) => {
    const item = images[i];
    set(images.filter((_, j) => j !== i));
    if (removedTimer.current) clearTimeout(removedTimer.current);
    setRemoved({ item, index: i });
    removedTimer.current = setTimeout(() => setRemoved(null), 6000);
  };

  const undoRemove = () => {
    if (!removed) return;
    const next = [...images];
    next.splice(Math.min(removed.index, next.length), 0, removed.item);
    set(next);
    setRemoved(null);
    if (removedTimer.current) clearTimeout(removedTimer.current);
  };

  async function upload(file: File) {
    setError(null);
    setFailedFile(null);
    setBusyCount(uploading + 1);
    try {
      const prepared = await downscaleImageFile(file);
      const form = new FormData();
      form.append("file", prepared);
      form.append("kind", "segment:other");
      const res = await fetchWithUploadRetry("/api/m/itinerary-photos", {
        method: "POST",
        headers: { "Idempotency-Key": crypto.randomUUID() },
        body: form,
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.path) {
        setError(body?.error?.message ?? "That photo could not be saved.");
        setFailedFile(file);
        return;
      }
      set([...images, { url: photoUrl(body.path as string), caption: "" }]);
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
      setFailedFile(file);
    } finally {
      setBusyCount(Math.max(0, uploading - 1));
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  return (
    <div className="space-y-3">
      {images.length === 0 && (
        <p className="text-ui-secondary text-ui-muted">No photos yet.</p>
      )}
      <div className="grid grid-cols-2 gap-2">
        {images.map((img, i) => (
          <div key={i} className="border border-ui-border rounded-ui shadow-card overflow-hidden bg-surface">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={img.url}
              alt={img.caption || ""}
              className="w-full aspect-square object-cover bg-canvas"
            />
            <div className="flex items-center justify-between px-1 py-1">
              <button
                type="button"
                onClick={() => move(i, -1)}
                disabled={i === 0}
                aria-label={`Move photo ${i + 1} earlier`}
                className="min-w-11 min-h-11 flex items-center justify-center text-ui-muted disabled:opacity-30 rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                <Icon icon={ChevronLeft} size={18} />
              </button>
              <button
                type="button"
                onClick={() => move(i, 1)}
                disabled={i === images.length - 1}
                aria-label={`Move photo ${i + 1} later`}
                className="min-w-11 min-h-11 flex items-center justify-center text-ui-muted disabled:opacity-30 rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                <Icon icon={ChevronRight} size={18} />
              </button>
              <button
                type="button"
                onClick={() => removeAt(i)}
                aria-label={`Remove photo ${i + 1}`}
                className="min-w-11 min-h-11 flex items-center justify-center text-ui-danger rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                <Icon icon={X} size={18} />
              </button>
            </div>
          </div>
        ))}
      </div>

      {removed && (
        <div className="flex items-center gap-3 rounded-ui bg-ui-text text-white text-ui-secondary px-4 py-2">
          <span>Photo removed</span>
          <button
            type="button"
            onClick={undoRemove}
            className="font-semibold text-amber-300"
          >
            Undo
          </button>
        </div>
      )}

      {error && (
        <div className="text-ui-secondary text-ui-danger">
          <p>{error}</p>
          {failedFile && (
            <button
              type="button"
              onClick={() => void upload(failedFile)}
              className="mt-1 rounded-ui bg-primary text-[var(--color-on-primary)] font-medium px-4 py-2 font-sans min-h-11 transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
            >
              Try the photo again
            </button>
          )}
        </div>
      )}

      <input
        ref={fileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void upload(f);
        }}
      />
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          disabled={atCap || uploading > 0}
          className="flex-1 rounded-ui bg-primary text-[var(--color-on-primary)] font-medium py-3 text-ui-secondary disabled:opacity-50 font-sans min-h-11 transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
        >
          {uploading > 0 ? "Uploading…" : "Upload a photo"}
        </button>
        <button
          type="button"
          onClick={() => setPickerOpen(true)}
          disabled={atCap}
          className="flex-1 rounded-ui border border-ui-border-strong bg-surface font-medium py-3 text-ui-secondary text-ui-text disabled:opacity-50 font-sans min-h-11 transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
        >
          Choose saved photo
        </button>
      </div>
      {atCap && (
        <p className="text-ui-caption text-ui-subtle">
          Up to {BLOCK_LIMITS.gallery.uiPhotos} photos in the app.
        </p>
      )}

      <PhotoLibraryPicker
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        onPick={(path) => {
          set([...images, { url: photoUrl(path), caption: "" }]);
          setPickerOpen(false);
        }}
        listUrl="/api/m/media"
        variant="mobile"
      />
    </div>
  );
}
