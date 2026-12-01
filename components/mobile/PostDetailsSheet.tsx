"use client";

// Post details sheet (parity slice B, 2026-12-01): excerpt,
// Instagram/YouTube links, and post tags for the phone editor —
// the same fields the desktop Edit Post form carries, in one
// guardrailed sheet. Edits stay local until Done; the editor's
// save engine carries them (autosave for drafts, explicit Save
// for published posts). Links are checked here with the same
// cleanSocialUrl the server uses, so a bad link is caught before
// it ever reaches a save.

import React, { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { Icon } from "@/components/ui/Icon";
import { Sheet } from "@/components/ui/Sheet";
import {
  INPUT_CLASSES,
  TEXTAREA_CLASSES,
  LABEL_CLASSES,
  HELPER_CLASSES,
  ERROR_CLASSES,
} from "@/components/ui/Field";
import { CTA_PRIMARY, CTA_SECONDARY } from "@/components/ui/cta-classes";
import { cleanSocialUrl } from "@/lib/social";

export interface PostDetailsValues {
  excerpt: string;
  instagramUrl: string;
  youtubeUrl: string;
  tags: string[];
}

/** Same normalisation the desktop TagInput compares with. */
function normaliseForCompare(s: string): string {
  return s
    .trim()
    .toLowerCase()
    .replace(/^#/, "")
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9-]/g, "");
}

export default function PostDetailsSheet({
  initial,
  onDone,
  onClose,
}: {
  initial: PostDetailsValues;
  onDone: (values: PostDetailsValues) => void;
  onClose: () => void;
}) {
  const [excerpt, setExcerpt] = useState(initial.excerpt);
  const [instagramUrl, setInstagramUrl] = useState(initial.instagramUrl);
  const [youtubeUrl, setYoutubeUrl] = useState(initial.youtubeUrl);
  const [tags, setTags] = useState<string[]>(initial.tags);
  const [tagInput, setTagInput] = useState("");
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const suggestTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Tag suggestions from the same endpoint the desktop TagInput
  // uses (favourites on empty query, matches while typing).
  useEffect(() => {
    if (suggestTimer.current) clearTimeout(suggestTimer.current);
    suggestTimer.current = setTimeout(async () => {
      try {
        const res = await fetch(
          `/api/tags/suggest?q=${encodeURIComponent(tagInput)}`
        );
        const data = (await res.json().catch(() => null)) as {
          tags?: string[];
        } | null;
        const taken = new Set(tags.map(normaliseForCompare));
        setSuggestions(
          (data?.tags ?? []).filter(
            (t) => !taken.has(normaliseForCompare(t))
          )
        );
      } catch {
        setSuggestions([]);
      }
    }, 200);
    return () => {
      if (suggestTimer.current) clearTimeout(suggestTimer.current);
    };
  }, [tagInput, tags]);

  function addTag(raw: string) {
    const name = raw.trim().replace(/^#/, "");
    const slug = normaliseForCompare(name);
    if (!slug) return;
    if (tags.some((t) => normaliseForCompare(t) === slug)) {
      setTagInput("");
      return;
    }
    setTags((prev) => [...prev, name]);
    setTagInput("");
    setSuggestions([]);
  }

  function handleDone() {
    try {
      cleanSocialUrl(instagramUrl, "instagram");
      cleanSocialUrl(youtubeUrl, "youtube");
    } catch (e) {
      setError(e instanceof Error ? e.message : "That link doesn't look right.");
      return;
    }
    onDone({
      excerpt: excerpt.trim(),
      instagramUrl: instagramUrl.trim(),
      youtubeUrl: youtubeUrl.trim(),
      tags,
    });
  }

  return (
    <Sheet
      title="Post details"
      ariaLabel="Post details"
      zClass="z-[60]"
      tall
      onClose={onClose}
      footer={
        <div className="flex gap-2">
          <button type="button" onClick={handleDone} className={`${CTA_PRIMARY} flex-1`}>
            Done
          </button>
          <button type="button" onClick={onClose} className={`${CTA_SECONDARY} flex-1`}>
            Cancel
          </button>
        </div>
      }
    >
      {error && <p className={`${ERROR_CLASSES} mb-3`}>{error}</p>}

      <div className="mb-4">
        <label htmlFor="post-excerpt" className={LABEL_CLASSES}>
          Summary (optional)
        </label>
        <textarea
          id="post-excerpt"
          value={excerpt}
          onChange={(e) => setExcerpt(e.target.value)}
          maxLength={500}
          rows={3}
          placeholder="A short summary of this post"
          className={TEXTAREA_CLASSES}
        />
        <p className={HELPER_CLASSES}>
          Shown in post lists and search results. Leave it blank and
          your opening words are used instead.
        </p>
      </div>

      <div className="mb-4">
        <label htmlFor="post-instagram" className={LABEL_CLASSES}>
          Instagram post link (optional)
        </label>
        <input
          id="post-instagram"
          type="url"
          inputMode="url"
          value={instagramUrl}
          onChange={(e) => setInstagramUrl(e.target.value)}
          placeholder="https://www.instagram.com/p/…"
          className={INPUT_CLASSES}
        />
      </div>

      <div className="mb-4">
        <label htmlFor="post-youtube" className={LABEL_CLASSES}>
          YouTube video link (optional)
        </label>
        <input
          id="post-youtube"
          type="url"
          inputMode="url"
          value={youtubeUrl}
          onChange={(e) => setYoutubeUrl(e.target.value)}
          placeholder="https://www.youtube.com/watch?v=…"
          className={INPUT_CLASSES}
        />
        <p className={HELPER_CLASSES}>
          If this post has a matching Instagram post or YouTube video,
          paste its link — the video plays right on the post page, and
          the Instagram link appears with it.
        </p>
      </div>

      <div className="mb-2">
        <label htmlFor="post-tags" className={LABEL_CLASSES}>
          Tags
        </label>
        {tags.length > 0 && (
          <div className="flex flex-wrap gap-2 mb-2">
            {tags.map((tag) => (
              <span
                key={tag}
                className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-3 py-2 font-sans text-ui-secondary font-medium text-[var(--color-primary-text)]"
              >
                #{tag}
                <button
                  type="button"
                  aria-label={`Remove tag ${tag}`}
                  onClick={() => setTags((prev) => prev.filter((t) => t !== tag))}
                  className="inline-flex h-6 w-6 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  <Icon icon={X} size={14} />
                </button>
              </span>
            ))}
          </div>
        )}
        <div className="flex gap-2">
          <input
            id="post-tags"
            type="text"
            value={tagInput}
            onChange={(e) => setTagInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                addTag(tagInput);
              }
            }}
            placeholder="Add a tag…"
            maxLength={100}
            className={INPUT_CLASSES}
          />
          <button
            type="button"
            disabled={!tagInput.trim()}
            onClick={() => addTag(tagInput)}
            className="shrink-0 rounded-ui border border-ui-border-strong bg-surface px-4 font-sans text-ui-body font-medium text-ui-text transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50"
          >
            Add
          </button>
        </div>
        {suggestions.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-2">
            {suggestions.slice(0, 8).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => addTag(s)}
                className="rounded-full border border-ui-border bg-surface px-3 py-2 font-sans text-ui-secondary text-ui-text transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                #{s}
              </button>
            ))}
          </div>
        )}
        <p className={HELPER_CLASSES}>
          Tags group related posts together on your site.
        </p>
      </div>
    </Sheet>
  );
}
