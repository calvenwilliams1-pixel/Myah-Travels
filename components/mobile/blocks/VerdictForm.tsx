"use client";

// Verdict sheet form: star-tap rating (tap a star to set, tap the
// same star again to clear — no slider, no half stars) + verdict
// text. Matches the desktop 1–5 integer stars.

import React from "react";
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
        <p className="text-sm font-medium text-gray-700 mb-1">Rating</p>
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
              className={`min-w-[48px] min-h-[48px] text-3xl leading-none ${
                rating >= star ? "text-amber-500" : "text-gray-300"
              }`}
            >
              ★
            </button>
          ))}
        </div>
        <p className="text-xs text-gray-400">
          {rating > 0 ? "Tap the same star again to clear it." : "Tap a star to rate."}
        </p>
      </div>
      <div>
        <label htmlFor="verdict-text" className="text-sm font-medium text-gray-700 block mb-1">
          Verdict
        </label>
        <textarea
          id="verdict-text"
          value={text}
          onChange={(e) => onChange({ ...data, text: e.target.value })}
          placeholder="Your final word on it…"
          maxLength={BLOCK_LIMITS.verdict.text}
          autoFocus
          className="w-full border border-gray-300 rounded-lg px-3 py-2.5 text-base min-h-[120px]"
        />
      </div>
    </div>
  );
}
