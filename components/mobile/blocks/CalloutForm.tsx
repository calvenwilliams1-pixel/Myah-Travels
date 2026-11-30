"use client";

// Callout sheet form: variant preset chips (Tip / Warning / Info —
// the desktop enum) + text.

import React from "react";
import { Info, Lightbulb, TriangleAlert, type LucideIcon } from "lucide-react";
import { BLOCK_LIMITS, CALLOUT_VARIANTS } from "@/lib/blocks/limits";
import { Icon } from "@/components/ui/Icon";

// UI polish pass: lucide glyphs replace the emoji prefixes; the
// words (and therefore the accessible names' wording) are unchanged.
const VARIANT_LABELS: Record<string, { icon: LucideIcon; word: string }> = {
  tip: { icon: Lightbulb, word: "Tip" },
  warning: { icon: TriangleAlert, word: "Warning" },
  info: { icon: Info, word: "Info" },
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
        <p className="font-sans text-sm font-medium text-ui-text mb-2">Style</p>
        <div className="flex gap-2" role="radiogroup" aria-label="Callout style">
          {CALLOUT_VARIANTS.map((v) => (
            <button
              key={v}
              type="button"
              role="radio"
              aria-checked={variant === v}
              onClick={() => onChange({ ...data, variant: v })}
              className={`inline-flex items-center gap-1.5 rounded-full px-4 min-h-[44px] font-sans text-sm font-medium border transition duration-100 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 ${
                variant === v
                  ? "bg-primary text-[var(--color-on-primary)] border-primary"
                  : "bg-surface text-ui-text border-ui-border-strong"
              }`}
            >
              <Icon icon={VARIANT_LABELS[v].icon} size={16} />
              {VARIANT_LABELS[v].word}
            </button>
          ))}
        </div>
      </div>
      <div>
        <label htmlFor="callout-text" className="font-sans text-sm font-medium text-ui-text block mb-1">
          Text
        </label>
        <textarea
          id="callout-text"
          value={text}
          onChange={(e) => onChange({ ...data, text: e.target.value })}
          placeholder="Write your tip, warning, or info…"
          maxLength={BLOCK_LIMITS.callout.text}
          autoFocus
          className="w-full border border-ui-border-strong rounded-ui px-3 py-2.5 font-sans text-base text-ui-text bg-surface focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary min-h-[120px]"
        />
      </div>
    </div>
  );
}
