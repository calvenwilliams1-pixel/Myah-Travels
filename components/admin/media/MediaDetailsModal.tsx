"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { X } from "lucide-react";
import { Icon } from "@/components/ui/Icon";
import {
  PHOTO_CATEGORIES,
  PHOTO_FOLDER,
  normalizePhotoCategory,
} from "@/lib/itinerary-photos-shared";

interface MediaDetailsModalProps {
  mediaId: number;
  fileName: string;
  folder: string | null;
  initialCaption: string | null;
  initialAltText: string | null;
  initialCategory: string | null;
  initialTags: string[];
  onClose: () => void;
}

/**
 * Edit one file's details (parity pass, 2026-12-01): label,
 * description, and — for itinerary photos — category and hashtags.
 * Saves through PATCH /api/media/[id], which shares the phone's
 * cleaning, caps and whole-array hashtag rules.
 */
export default function MediaDetailsModal({
  mediaId,
  fileName,
  folder,
  initialCaption,
  initialAltText,
  initialCategory,
  initialTags,
  onClose,
}: MediaDetailsModalProps) {
  const router = useRouter();
  const isPhoto = folder === PHOTO_FOLDER;
  const [caption, setCaption] = useState(initialCaption ?? "");
  const [altText, setAltText] = useState(initialAltText ?? "");
  const [category, setCategory] = useState(normalizePhotoCategory(initialCategory));
  const [tags, setTags] = useState<string[]>(initialTags);
  const [tagDraft, setTagDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  function addTag() {
    const raw = tagDraft.trim().replace(/^#+/, "");
    if (!raw) return;
    setTags((t) => (t.includes(raw.toLowerCase()) ? t : [...t, raw.toLowerCase()]));
    setTagDraft("");
  }

  async function save() {
    setSaving(true);
    setError("");
    const body: Record<string, unknown> = {
      caption: caption === "" ? null : caption,
      altText: altText === "" ? null : altText,
    };
    if (isPhoto) {
      body.category = category;
      body.tags = tags;
    }
    try {
      const res = await fetch(`/api/media/${mediaId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || "Couldn't save. Try again.");
        return;
      }
      router.refresh();
      onClose();
    } catch {
      setError("Couldn't save. Try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-lg bg-white p-5 shadow-xl"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={`Details for ${fileName}`}
      >
        <h3 className="mb-4 font-semibold">Details — {fileName}</h3>

        <div className="space-y-4">
          <label className="block">
            <span className="mb-1 block text-sm font-medium text-gray-700">Label</span>
            <input
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary focus:outline-none"
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              placeholder="A short name for this file"
              maxLength={200}
            />
          </label>

          <label className="block">
            <span className="mb-1 block text-sm font-medium text-gray-700">
              Description (for screen readers)
            </span>
            <input
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary focus:outline-none"
              value={altText}
              onChange={(e) => setAltText(e.target.value)}
              maxLength={300}
            />
          </label>

          {isPhoto && (
            <>
              <label className="block">
                <span className="mb-1 block text-sm font-medium text-gray-700">Category</span>
                <select
                  className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm bg-white"
                  value={category}
                  onChange={(e) => setCategory(e.target.value as typeof category)}
                >
                  {PHOTO_CATEGORIES.map((c) => (
                    <option key={c.slug} value={c.slug}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </label>

              <div>
                <span className="mb-1 block text-sm font-medium text-gray-700">Hashtags</span>
                <div className="flex flex-wrap gap-1.5">
                  {tags.map((t) => (
                    <span
                      key={t}
                      className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary"
                    >
                      #{t}
                      <button
                        type="button"
                        aria-label={`Remove #${t}`}
                        onClick={() => setTags((prev) => prev.filter((x) => x !== t))}
                        className="inline-flex items-center justify-center text-primary/70 hover:text-primary"
                      >
                        <Icon icon={X} size={12} />
                      </button>
                    </span>
                  ))}
                </div>
                <div className="mt-2 flex gap-2">
                  <input
                    className="flex-1 rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary focus:outline-none"
                    value={tagDraft}
                    onChange={(e) => setTagDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        addTag();
                      }
                    }}
                    placeholder="Add a hashtag, e.g. kyoto"
                    maxLength={30}
                  />
                  <button
                    type="button"
                    onClick={addTag}
                    className="rounded-lg bg-gray-100 px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-200"
                  >
                    Add
                  </button>
                </div>
                <p className="mt-1 text-xs text-gray-500">Up to 10 hashtags.</p>
              </div>
            </>
          )}
        </div>

        {error && <p className="mt-3 text-sm text-red-600">{error}</p>}

        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium hover:bg-gray-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void save()}
            disabled={saving}
            className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-white hover:bg-primary-dark disabled:opacity-60"
          >
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
      </div>
    </div>
  );
}
