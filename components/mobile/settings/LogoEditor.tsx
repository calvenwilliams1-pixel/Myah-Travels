"use client";

/**
 * Logo editor (settings surface v1.2, 2026-11-30): current
 * logo (or "Using your site name"), a picker over images that
 * are safe to make public (brand/ first), upload-new with the
 * resume-aware retry client, and "Use my name instead". The
 * phone only ever sends a media id — the server derives the
 * stored path.
 */

import React, { useCallback, useEffect, useRef, useState } from "react";
import { Check, ImagePlus } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { fetchWithUploadRetry } from "@/lib/client/upload-retry";
import { resolveLogoSrc } from "@/lib/theme";
import {
  useGroupSave,
  type GroupValues,
  type GroupView,
} from "./settings-client";
import { ConflictBanner, ErrorBanner, FieldError } from "./SettingsBanners";

interface Candidate {
  id: number;
  path: string;
  thumbPath: string;
}

export function LogoEditor({
  initial,
  siteName,
}: {
  initial: GroupView;
  siteName: string;
}) {
  const [savedMediaId, setSavedMediaId] = useState<number | null>(
    typeof initial.values.mediaId === "number" ? initial.values.mediaId : null
  );
  const [savedLogoPath, setSavedLogoPath] = useState(String(initial.values.logo_path ?? ""));
  const [selected, setSelected] = useState<number | null>(
    typeof initial.values.mediaId === "number" ? initial.values.mediaId : null
  );
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [loadingCandidates, setLoadingCandidates] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const applyValues = (values: GroupValues) => {
    const mediaId = typeof values.mediaId === "number" ? values.mediaId : null;
    setSavedMediaId(mediaId);
    setSelected(mediaId);
    setSavedLogoPath(String(values.logo_path ?? ""));
  };

  const { saving, justSaved, conflict, error, fields, save, useLatest, keepMine } =
    useGroupSave("logo", initial, applyValues);

  const loadCandidates = useCallback(async () => {
    try {
      const res = await fetch("/api/m/media?logo=1");
      const data = (await res.json().catch(() => null)) as { items?: Candidate[] } | null;
      setCandidates(Array.isArray(data?.items) ? data.items : []);
    } catch {
      setCandidates([]);
    } finally {
      setLoadingCandidates(false);
    }
  }, []);

  useEffect(() => {
    void loadCandidates();
  }, [loadCandidates]);

  const onUpload = async (file: File) => {
    setUploading(true);
    setUploadError(null);
    const form = new FormData();
    form.append("file", file);
    try {
      const res = await fetchWithUploadRetry("/api/m/site-logo", {
        method: "POST",
        headers: { "Idempotency-Key": crypto.randomUUID() },
        body: form,
      });
      const data = (await res.json().catch(() => null)) as
        | { mediaId?: number; path?: string; error?: { message?: string } }
        | null;
      if (!res.ok || typeof data?.mediaId !== "number" || !data.path) {
        setUploadError(data?.error?.message ?? "That logo could not be uploaded. Please try again.");
        return;
      }
      const candidate = { id: data.mediaId, path: data.path, thumbPath: data.path };
      setCandidates((prev) => [candidate, ...prev.filter((c) => c.id !== candidate.id)]);
      setSelected(candidate.id);
    } catch {
      setUploadError("That logo could not be uploaded. Check your connection and try again.");
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const selectedCandidate = candidates.find((c) => c.id === selected);
  const previewSrc =
    selected !== null
      ? selectedCandidate
        ? `/api/uploads/${selectedCandidate.path}`
        : resolveLogoSrc(savedLogoPath)
      : "";
  const dirty = selected !== savedMediaId || (selected === null && savedLogoPath !== "");

  const onSave = () => {
    void save(
      { mediaId: selected },
      {
        undoBody: (previous, newHash) => {
          const prevPath = String(previous.logo_path ?? "");
          const prevId = typeof previous.mediaId === "number" ? previous.mediaId : null;
          // A desktop-pasted logo with no media row can't be
          // restored through this API — don't offer Undo then.
          if (prevPath !== "" && prevId === null) return null;
          return { baseHash: newHash, mediaId: prevId };
        },
      }
    );
  };

  return (
    <div>
      {conflict && <ConflictBanner onUseLatest={useLatest} onKeepMine={keepMine} />}
      {error && <ErrorBanner message={error} />}
      {uploadError && <ErrorBanner message={uploadError} />}

      <div className="overflow-hidden rounded-ui-lg border border-ui-border bg-white shadow-card mb-4">
        <div className="flex items-center min-h-14 px-4 py-3">
          {previewSrc ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={previewSrc}
              alt="Your logo"
              className="max-h-10 max-w-[220px] object-contain"
            />
          ) : (
            <span className="text-ui-row font-semibold text-gray-900 truncate">
              {siteName || "MyCalTravels"}
            </span>
          )}
        </div>
      </div>
      <p className="text-ui-secondary text-ui-muted mb-4">
        {selected !== null
          ? "This shows at the top of every page."
          : "Using your site name at the top of every page."}
      </p>

      <div className="flex flex-wrap gap-2 mb-4">
        <Button
          variant="secondary"
          onClick={() => fileRef.current?.click()}
          disabled={uploading}
          className="min-h-11"
        >
          <ImagePlus className="h-4 w-4 mr-2" aria-hidden="true" />
          {uploading ? "Uploading…" : "Upload a new logo"}
        </Button>
        {(savedLogoPath !== "" || selected !== null) && (
          <Button
            variant="ghost"
            onClick={() => setSelected(null)}
            disabled={selected === null}
            className="min-h-11"
          >
            Use my name instead
          </Button>
        )}
        <input
          ref={fileRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          className="hidden"
          aria-label="Upload a new logo"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void onUpload(file);
          }}
        />
      </div>

      {loadingCandidates ? (
        <p className="text-ui-secondary text-ui-muted">Loading your images…</p>
      ) : candidates.length === 0 ? (
        <p className="text-ui-secondary text-ui-muted">
          No images yet. Upload a logo to get started.
        </p>
      ) : (
        <div className="grid grid-cols-3 gap-2" role="listbox" aria-label="Choose a logo">
          {candidates.map((candidate) => {
            const isSelected = selected === candidate.id;
            return (
              <button
                key={candidate.id}
                type="button"
                role="option"
                aria-selected={isSelected}
                onClick={() => setSelected(candidate.id)}
                className={`relative aspect-square overflow-hidden rounded-ui-md border bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                  isSelected ? "border-primary ring-2 ring-primary" : "border-ui-border"
                }`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={`/api/uploads/${candidate.thumbPath}`}
                  alt=""
                  className="h-full w-full object-contain p-1"
                  loading="lazy"
                />
                {isSelected && (
                  <span className="absolute right-1 top-1 flex h-6 w-6 items-center justify-center rounded-full bg-primary text-white">
                    <Check className="h-4 w-4" aria-hidden="true" />
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}
      <FieldError message={fields?.mediaId} />

      <div className="fixed bottom-24 inset-x-4 z-50 max-w-[640px] mx-auto">
        <div className="flex items-center gap-3 rounded-ui-lg border border-ui-border bg-surface shadow-card px-4 py-3">
          <Button onClick={onSave} disabled={!dirty || saving} saved={justSaved} className="min-h-11 flex-1">
            {saving ? "Saving…" : selected === null ? "Use my name" : "Use this logo"}
          </Button>
          {dirty && !saving && <span className="text-ui-secondary text-ui-muted">Unsaved changes</span>}
        </div>
      </div>
      <div className="h-24" aria-hidden="true" />
    </div>
  );
}
