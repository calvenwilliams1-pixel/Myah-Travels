"use client";

import React, { useState } from "react";

interface LogoCandidate {
  id: number;
  filePath: string;
  folder: string;
}

/**
 * Desktop logo picker (parity pass, 2026-12-01): replaces the raw
 * logo_path text input with the phone's choices — pick an uploaded
 * photo, upload a new logo, or none. The value rides into the
 * settings form through the hidden input, so Save Settings stays
 * one button. Candidates come from listLogoCandidates (never a
 * client-trip photo); uploads go through processLogoUpload.
 */
export default function LogoPicker({
  initialLogoPath,
}: {
  initialLogoPath: string;
}) {
  const [logoPath, setLogoPath] = useState(initialLogoPath);
  const [candidates, setCandidates] = useState<LogoCandidate[] | null>(null);
  const [loadingCandidates, setLoadingCandidates] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");

  async function loadCandidates() {
    setLoadingCandidates(true);
    setError("");
    try {
      const res = await fetch("/api/media?logo=1");
      const data = await res.json();
      if (!res.ok) throw new Error("failed");
      setCandidates((data.items ?? []) as LogoCandidate[]);
    } catch {
      setError("Couldn't load your photos. Try again.");
    } finally {
      setLoadingCandidates(false);
    }
  }

  async function handleUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setError("");
    try {
      const formData = new FormData();
      formData.append("file", file);
      const res = await fetch("/api/settings/logo", { method: "POST", body: formData });
      const data = await res.json();
      if (!res.ok || !data.path) {
        setError(data.error || "That logo didn't upload. Try again.");
      } else {
        setLogoPath(data.path);
      }
    } catch {
      setError("That logo didn't upload. Try again.");
    } finally {
      setUploading(false);
      e.target.value = "";
    }
  }

  return (
    <div>
      <span className="block text-sm font-medium text-gray-700 mb-1">Logo</span>
      <input type="hidden" name="logo_path" value={logoPath} />

      <div className="flex items-center gap-3 rounded-lg border border-gray-200 px-3 py-2">
        {logoPath ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={logoPath} alt="" className="h-10 w-auto max-w-[160px] object-contain" />
        ) : (
          <span className="text-sm text-gray-500">No logo — the site name shows instead.</span>
        )}
      </div>

      <div className="mt-2 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={loadCandidates}
          disabled={loadingCandidates}
          className="rounded-lg bg-gray-100 px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-200 disabled:opacity-60"
        >
          {loadingCandidates ? "Loading…" : "Pick from photos"}
        </button>
        <label className="cursor-pointer">
          <input
            type="file"
            accept="image/*"
            onChange={handleUpload}
            className="hidden"
            disabled={uploading}
          />
          <span className="inline-block rounded-lg bg-gray-100 px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-200">
            {uploading ? "Uploading…" : "Upload a logo"}
          </span>
        </label>
        {logoPath && (
          <button
            type="button"
            onClick={() => setLogoPath("")}
            className="rounded-lg bg-gray-100 px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-200"
          >
            No logo
          </button>
        )}
      </div>

      {error && <p className="mt-2 text-sm text-red-600">{error}</p>}

      {candidates !== null &&
        (candidates.length === 0 ? (
          <p className="mt-2 text-sm text-gray-500">
            No photos to pick from yet. Upload a logo instead.
          </p>
        ) : (
          <div className="mt-2 grid grid-cols-4 gap-2 sm:grid-cols-6">
            {candidates.map((c) => {
              const src = `/api/uploads/${c.filePath}`;
              const selected = logoPath === src;
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setLogoPath(src)}
                  aria-pressed={selected}
                  className={`overflow-hidden rounded-lg border-2 bg-white p-1 ${
                    selected ? "border-primary" : "border-gray-200 hover:border-gray-300"
                  }`}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={src} alt="" className="h-12 w-full object-contain" loading="lazy" />
                </button>
              );
            })}
          </div>
        ))}
    </div>
  );
}
