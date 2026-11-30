"use client";

// Pros & Cons sheet form: two stacked lists (phone width), add /
// remove rows. UI cap per list; existing rows beyond it (desktop
// data) shown in full.

import React from "react";
import { X } from "lucide-react";
import { BLOCK_LIMITS } from "@/lib/blocks/limits";
import { Icon } from "@/components/ui/Icon";

export default function ProsConsForm({
  data,
  onChange,
}: {
  data: Record<string, unknown>;
  onChange: (next: Record<string, unknown>) => void;
  onBusyChange?: (busy: boolean) => void;
}) {
  const pros: string[] = Array.isArray(data.pros) ? (data.pros as string[]) : [];
  const cons: string[] = Array.isArray(data.cons) ? (data.cons as string[]) : [];

  const list = (
    key: "pros" | "cons",
    items: string[],
    heading: string,
    addLabel: string,
    headingClass: string
  ) => {
    const atCap = items.length >= BLOCK_LIMITS.prosCons.uiItems;
    const set = (next: string[]) => onChange({ ...data, [key]: next });
    return (
      <div>
        <p className={`font-sans text-xs font-semibold mb-2 ${headingClass}`}>{heading}</p>
        <div className="space-y-2">
          {items.map((item, i) => (
            <div key={i} className="flex items-center gap-1.5">
              <input
                type="text"
                value={item ?? ""}
                onChange={(e) =>
                  set(items.map((v, j) => (j === i ? e.target.value : v)))
                }
                maxLength={BLOCK_LIMITS.prosCons.item}
                aria-label={`${heading} ${i + 1}`}
                className="flex-1 border border-ui-border-strong rounded-ui px-3 py-2.5 font-sans text-base text-ui-text bg-surface focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary"
              />
              <button
                type="button"
                onClick={() => set(items.filter((_, j) => j !== i))}
                aria-label={`Remove ${heading} ${i + 1}`}
                className="min-w-[44px] min-h-[44px] flex items-center justify-center text-danger shrink-0 rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                <Icon icon={X} size={18} />
              </button>
            </div>
          ))}
        </div>
        <button
          type="button"
          onClick={() => set([...items, ""])}
          disabled={atCap}
          className="mt-2 rounded-ui border border-ui-border-strong bg-surface font-medium px-4 py-2.5 font-sans text-sm text-ui-text disabled:opacity-50 min-h-11 transition duration-100 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
        >
          {addLabel}
        </button>
        {atCap && (
          <p className="text-xs text-ui-subtle mt-1">
            Up to {BLOCK_LIMITS.prosCons.uiItems} in the app.
          </p>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-6">
      {list("pros", pros, "PROS", "+ Add a pro", "text-green-800")}
      {list("cons", cons, "CONS", "+ Add a con", "text-danger")}
    </div>
  );
}
