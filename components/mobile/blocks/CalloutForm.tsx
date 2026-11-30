"use client";

// Callout sheet form: variant preset chips (Tip / Warning / Info —
// the desktop enum) + text.

import React from "react";
import { BLOCK_LIMITS, CALLOUT_VARIANTS } from "@/lib/blocks/limits";

const VARIANT_LABELS: Record<string, string> = {
  tip: "💡 Tip",
  warning: "⚠️ Warning",
  info: "ℹ️ Info",
};

export default function CalloutForm({
  data,
  onChange,
}: {
  data: Record<string, unknown>;
  onChange: (next: Record<string, unknown>) => void;
  onBusyChange?: (busy: boolean) => void;
}) {
  const variant = typeof data.variant === "string" ? data.variant : "tip";
  const text = typeof data.text === "string" ? data.text : "";

  return (
    <div className="space-y-4">
      <div>
        <p className="text-sm font-medium text-gray-700 mb-2">Style</p>
        <div className="flex gap-2" role="radiogroup" aria-label="Callout style">
          {CALLOUT_VARIANTS.map((v) => (
            <button
              key={v}
              type="button"
              role="radio"
              aria-checked={variant === v}
              onClick={() => onChange({ ...data, variant: v })}
              className={`rounded-full px-4 min-h-[44px] text-sm font-medium border ${
                variant === v
                  ? "bg-primary text-white border-primary"
                  : "bg-white text-gray-700 border-gray-300"
              }`}
            >
              {VARIANT_LABELS[v]}
            </button>
          ))}
        </div>
      </div>
      <div>
        <label htmlFor="callout-text" className="text-sm font-medium text-gray-700 block mb-1">
          Text
        </label>
        <textarea
          id="callout-text"
          value={text}
          onChange={(e) => onChange({ ...data, text: e.target.value })}
          placeholder="Write your tip, warning, or info…"
          maxLength={BLOCK_LIMITS.callout.text}
          autoFocus
          className="w-full border border-gray-300 rounded-lg px-3 py-2.5 text-base min-h-[120px]"
        />
      </div>
    </div>
  );
}
