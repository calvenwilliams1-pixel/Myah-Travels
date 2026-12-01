"use client";

// Verdict sheet form: star-tap rating (tap a star to set, tap the
// same star again to clear — no slider, no half stars) + verdict
// text. Matches the desktop 1–5 integer stars.

import React from "react";
import { Star } from "lucide-react";
import { TEXTAREA_CLASSES } from "@/components/ui/Field";
import { BLOCK_LIMITS } from "@/lib/blocks/limits";

export default function VerdictForm({
  data,
  onChange,
}: {
  data: Record<string, unknown>;
  onChange: (next: Record<string, unknown>) => void;
  onBusyChange?: (busy: boolean) => void;
}) {
  const rating =
    typeof data.rating === "number" && data.rating > 0
      ? Math.min(5, Math.round(data.rating))
      : 0;
  const text = typeof data.text === "string" ? data.text : "";

  return (
    <div className="space-y-4">
      <div>
        <p className="font-sans text-ui-secondary font-medium text-ui-text mb-1">Rating</p>
        <div className="flex items-center gap-1" role="radiogroup" aria-label="Rating">
          {[1, 2, 3, 4, 5].map((star) => (
            <button
              key={star}
              type="button"
              role="radio"
              aria-checked={rating === star}
              aria-label={`${star} star${star === 1 ? "" : "s"}`}
              onClick={() =>
                onChange({ ...data, rating: rating === star ? 0 : star })
              }
              className={`min-w-12 min-h-12 flex items-center justify-center rounded-ui-sm transition duration-press active:scale-[0.95] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                rating >= star ? "text-amber-500" : "text-ui-border-strong"
              }`}
            >
              <Star
                size={32}
                strokeWidth={1.75}
                fill={rating >= star ? "currentColor" : "none"}
                aria-hidden="true"
                focusable="false"
              />
            </button>
          ))}
        </div>
        <p className="text-ui-caption text-ui-subtle">
          {rating > 0 ? "Tap the same star again to clear it." : "Tap a star to rate."}
        </p>
      </div>
      <div>
        <label htmlFor="verdict-text" className="font-sans text-ui-secondary font-medium text-ui-text block mb-1">
          Verdict
        </label>
        <textarea
          id="verdict-text"
          value={text}
          onChange={(e) => onChange({ ...data, text: e.target.value })}
          placeholder="Your final word on it…"
          maxLength={BLOCK_LIMITS.verdict.text}
          autoFocus
          className={`${TEXTAREA_CLASSES} min-h-[120px]`}
        />
      </div>
    </div>
  );
}
