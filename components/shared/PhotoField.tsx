"use client";

import React, { useEffect, useRef, useState } from "react";
import { ImagePlus } from "lucide-react";
import { PhotoCard } from "@/components/ui/PhotoCard";
import { downscaleImageFile } from "@/lib/client/downscale-image";
import { fetchWithUploadRetry } from "@/lib/client/upload-retry";
import {
  categoryForKind,
  photoUrl,
  type PhotoKind,
} from "@/lib/itinerary-photos-shared";
import PhotoLibraryPicker from "./PhotoLibraryPicker";

/**
 * "Add photo" control shared by the desktop editor and the /m
 * sheets. Pick → downscale → upload → onChange(stored path). The
 * parent persists the path through its normal save. Remove only
 * clears the path (files are never deleted here).
 *
 * Library (migration 0041): when `libraryUrl` is given, a "Choose
 * saved photo" button opens the saved-photo picker — but only once
 * the library has at least one photo (progressive disclosure: a
 * fresh site looks exactly as before). Uploads carry the editor
 * context (`uploadKind` + `uploadLabel`) so the server can auto-file
 * the photo into a category with a name label.
 */

// One count check per list URL per page load, shared by every
// PhotoField on the page.
const libraryTotalCache = new Map<string, Promise<number>>();

function fetchLibraryTotal(listUrl: string): Promise<number> {
  const cached = libraryTotalCache.get(listUrl);
  if (cached) return cached;
  const promise = (async () => {
    try {
      const url = new URL(listUrl, window.location.origin);
      url.searchParams.set("limit", "1");
      const res = await fetch(url.toString());
      if (!res.ok) return 0;
      const data = await res.json().catch(() => null);
      if (typeof data?.total === "number") return data.total;
      return Array.isArray(data?.items) ? data.items.length : 0;
    } catch {
      return 0;
    }
  })();
  libraryTotalCache.set(listUrl, promise);
  return promise;
}

export default function PhotoField({
  value,
  onChange,
  uploadUrl,
  uploadHeaders,
  label = "Photo (optional)",
  uploadKind,
  uploadLabel,
  libraryUrl,
  propertyName,
  pickerVariant = "desktop",
  onBusyChange,
  downscaleMaxDim,
}: {
  value: string | null;
  /** pickedAlt is set only when the photo came from the library picker. */
  onChange: (path: string | null, pickedAlt?: string | null) => void;
  uploadUrl: string;
  uploadHeaders?: Record<string, string>;
  label?: string;
  /** Editor context for library auto-filing (see PHOTO_KINDS). */
  uploadKind?: PhotoKind;
  /** Current stay name / segment title, stored as the photo's label. */
  uploadLabel?: string;
  /** Saved-photo list endpoint; omit to hide the library button. */
  libraryUrl?: string;
  /** Stay editors: enables "Used before for this property" in the picker. */
  propertyName?: string;
  pickerVariant?: "desktop" | "mobile";
  /** Fires when an upload starts/stops (block sheets disable Done). */
  onBusyChange?: (busy: boolean) => void;
  /** Client downscale cap; default 2000. The welcome hero passes 2400. */
  downscaleMaxDim?: number;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    onBusyChange?.(busy);
  }, [busy, onBusyChange]);
  const [error, setError] = useState<string | null>(null);
  const [failedFile, setFailedFile] = useState<File | null>(null);
  const [thumbBroken, setThumbBroken] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [libraryNonEmpty, setLibraryNonEmpty] = useState(false);

  useEffect(() => {
    if (!libraryUrl) return;
    let cancelled = false;
    void fetchLibraryTotal(libraryUrl).then((total) => {
      if (!cancelled && total > 0) setLibraryNonEmpty(true);
    });
    return () => {
      cancelled = true;
    };
  }, [libraryUrl]);

  async function handleFile(file: File) {
    setBusy(true);
    setError(null);
    setFailedFile(null);
    try {
      const prepared = await downscaleImageFile(file, downscaleMaxDim);
      const form = new FormData();
      form.append("file", prepared);
      if (uploadKind) form.append("kind", uploadKind);
      if (uploadLabel) form.append("label", uploadLabel);
      // Resume-aware retries (phone slept mid-upload): same headers
      // — including the caller's Idempotency-Key — on every attempt.
      const res = await fetchWithUploadRetry(uploadUrl, {
        method: "POST",
        headers: uploadHeaders,
        body: form,
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.path) {
        setError(
          data?.error?.message ??
            data?.error ??
            "That photo could not be saved. Please try again."
        );
        setFailedFile(file);
        return;
      }
      setThumbBroken(false);
      // The library now has at least this photo — reveal the picker.
      if (libraryUrl) {
        libraryTotalCache.set(libraryUrl, Promise.resolve(1));
        setLibraryNonEmpty(true);
      }
      onChange(data.path as string);
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
      setFailedFile(file);
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  const showThumb = !!value && !thumbBroken;
  const showLibraryButton = !!libraryUrl && libraryNonEmpty;

  return (
    <div>
      <label className="block text-sm font-medium text-ui-text mb-1">{label}</label>
      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleFile(f);
        }}
      />
      {/* Action buttons carry min-h-11 (44px touch targets, bug-hunt pass3 R2) —
          the cover-photo row is Myah's primary /m editing control. */}
      {showThumb ? (
        <div className="flex items-center gap-3">
          <PhotoCard
            src={photoUrl(value)}
            ratio="3/2"
            onError={() => setThumbBroken(true)}
            className="h-14 shrink-0"
          />
          <div className="flex gap-3 flex-wrap">
            <button
              type="button"
              disabled={busy}
              onClick={() => inputRef.current?.click()}
              className="inline-flex min-h-11 items-center px-1 text-sm text-primary hover:underline disabled:opacity-50"
            >
              {busy ? "Uploading…" : "Replace"}
            </button>
            {showLibraryButton && (
              <button
                type="button"
                disabled={busy}
                onClick={() => setPickerOpen(true)}
                className="inline-flex min-h-11 items-center px-1 text-sm text-primary hover:underline disabled:opacity-50"
              >
                Choose saved
              </button>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={() => onChange(null)}
              className="inline-flex min-h-11 items-center px-1 text-sm text-danger hover:underline disabled:opacity-50"
            >
              Remove
            </button>
          </div>
        </div>
      ) : (
        <div className="flex gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => inputRef.current?.click()}
            className="flex-1 min-h-11 py-2 text-sm border border-dashed border-ui-border-strong rounded-ui text-ui-muted hover:border-primary hover:text-primary disabled:opacity-50 inline-flex items-center justify-center gap-2"
          >
            {busy ? "Uploading…" : (<><ImagePlus size={16} strokeWidth={1.75} aria-hidden="true" /> Add photo</>)}
          </button>
          {showLibraryButton && (
            <button
              type="button"
              disabled={busy}
              onClick={() => setPickerOpen(true)}
              className="flex-1 min-h-11 py-2 text-sm border border-dashed border-ui-border-strong rounded-ui text-ui-muted hover:border-primary hover:text-primary disabled:opacity-50 inline-flex items-center justify-center"
            >
              Choose saved photo
            </button>
          )}
        </div>
      )}
      {error && (
        <p className="text-danger text-sm mt-1">
          {error}{" "}
          {failedFile && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleFile(failedFile)}
              className="font-medium text-primary underline disabled:opacity-50"
            >
              Try again
            </button>
          )}
        </p>
      )}
      {libraryUrl && (
        <PhotoLibraryPicker
          open={pickerOpen}
          onClose={() => setPickerOpen(false)}
          onPick={(path, alt) => {
            setThumbBroken(false);
            onChange(path, alt);
          }}
          listUrl={libraryUrl}
          initialCategory={uploadKind ? categoryForKind(uploadKind) : "all"}
          propertyName={propertyName}
          variant={pickerVariant}
        />
      )}
    </div>
  );
}
