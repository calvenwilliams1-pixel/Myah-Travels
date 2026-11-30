"use client";

import React, { useRef, useState } from "react";
import { downscaleImageFile } from "@/lib/client/downscale-image";
import { photoUrl } from "@/lib/itinerary-photos-shared";

/**
 * "Add photo" control shared by the desktop editor and the /m
 * sheets. Pick → downscale → upload → onChange(stored path). The
 * parent persists the path through its normal save. Remove only
 * clears the path (files are never deleted here).
 */
export default function PhotoField({
  value,
  onChange,
  uploadUrl,
  uploadHeaders,
  label = "Photo (optional)",
}: {
  value: string | null;
  onChange: (path: string | null) => void;
  uploadUrl: string;
  uploadHeaders?: Record<string, string>;
  label?: string;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [thumbBroken, setThumbBroken] = useState(false);

  async function handleFile(file: File) {
    setBusy(true);
    setError(null);
    try {
      const prepared = await downscaleImageFile(file);
      const form = new FormData();
      form.append("file", prepared);
      const res = await fetch(uploadUrl, {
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
        return;
      }
      setThumbBroken(false);
      onChange(data.path as string);
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  const showThumb = !!value && !thumbBroken;

  return (
    <div>
      <label className="block text-sm font-medium text-gray-700 mb-1">{label}</label>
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
      {showThumb ? (
        <div className="flex items-center gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element -- editor thumbnail of a pre-sized variant */}
          <img
            src={photoUrl(value)}
            alt=""
            onError={() => setThumbBroken(true)}
            className="h-14 w-20 rounded-md object-cover border border-gray-200"
          />
          <div className="flex gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => inputRef.current?.click()}
              className="text-sm text-primary hover:underline disabled:opacity-50"
            >
              {busy ? "Uploading…" : "Replace"}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => onChange(null)}
              className="text-sm text-red-500 hover:underline disabled:opacity-50"
            >
              Remove
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          disabled={busy}
          onClick={() => inputRef.current?.click()}
          className="w-full py-2 text-sm border border-dashed border-gray-300 rounded-lg text-gray-600 hover:border-primary hover:text-primary disabled:opacity-50"
        >
          {busy ? "Uploading…" : "📷 Add photo"}
        </button>
      )}
      {error && <p className="text-red-600 text-sm mt-1">{error}</p>}
    </div>
  );
}
