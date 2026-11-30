"use client";

// Quick Facts sheet form: label/value rows with add, remove, and
// up/down reorder. UI cap disables Add; existing rows beyond the
// cap (desktop data) are shown in full, never truncated.

import React from "react";
import { ChevronDown, ChevronUp, X } from "lucide-react";
import { BLOCK_LIMITS } from "@/lib/blocks/limits";
import { Icon } from "@/components/ui/Icon";

interface Fact {
  label: string;
  value: string;
  [key: string]: unknown;
}

export default function QuickFactsForm({
  data,
  onChange,
}: {
  data: Record<string, unknown>;
  onChange: (next: Record<string, unknown>) => void;
  onBusyChange?: (busy: boolean) => void;
}) {
  const facts: Fact[] = Array.isArray(data.facts)
    ? (data.facts as Fact[])
    : [];
  const atCap = facts.length >= BLOCK_LIMITS.quickFacts.uiRows;

  const set = (next: Fact[]) => onChange({ ...data, facts: next });

  const update = (i: number, field: "label" | "value", value: string) =>
    set(facts.map((f, j) => (j === i ? { ...f, [field]: value } : f)));

  const move = (i: number, dir: -1 | 1) => {
    const j = i + dir;
    if (j < 0 || j >= facts.length) return;
    const next = [...facts];
    [next[i], next[j]] = [next[j], next[i]];
    set(next);
  };

  return (
    <div className="space-y-3">
      {facts.length === 0 && (
        <p className="text-sm text-ui-muted">
          No facts yet — add things like Best time, Getting there, or
          Cost.
        </p>
      )}
      {facts.map((fact, i) => (
        <div key={i} className="flex items-start gap-1.5">
          <div className="flex-1 space-y-1.5">
            <input
              type="text"
              value={fact.label ?? ""}
              onChange={(e) => update(i, "label", e.target.value)}
              placeholder="Label (e.g., Best time)"
              maxLength={BLOCK_LIMITS.quickFacts.label}
              aria-label={`Fact ${i + 1} label`}
              className="w-full border border-ui-border-strong rounded-ui px-3 py-2.5 font-sans text-base text-ui-text bg-surface focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary"
            />
            <input
              type="text"
              value={fact.value ?? ""}
              onChange={(e) => update(i, "value", e.target.value)}
              placeholder="Value (e.g., April)"
              maxLength={BLOCK_LIMITS.quickFacts.value}
              aria-label={`Fact ${i + 1} value`}
              className="w-full border border-ui-border-strong rounded-ui px-3 py-2.5 font-sans text-base text-ui-text bg-surface focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary"
            />
          </div>
          <div className="flex flex-col shrink-0">
            <button
              type="button"
              onClick={() => move(i, -1)}
              disabled={i === 0}
              aria-label={`Move fact ${i + 1} up`}
              className="min-w-[44px] min-h-[36px] flex items-center justify-center text-ui-muted disabled:opacity-30 rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <Icon icon={ChevronUp} size={18} />
            </button>
            <button
              type="button"
              onClick={() => move(i, 1)}
              disabled={i === facts.length - 1}
              aria-label={`Move fact ${i + 1} down`}
              className="min-w-[44px] min-h-[36px] flex items-center justify-center text-ui-muted disabled:opacity-30 rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <Icon icon={ChevronDown} size={18} />
            </button>
            <button
              type="button"
              onClick={() => set(facts.filter((_, j) => j !== i))}
              aria-label={`Remove fact ${i + 1}`}
              className="min-w-[44px] min-h-[36px] flex items-center justify-center text-danger rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <Icon icon={X} size={18} />
            </button>
          </div>
        </div>
      ))}
      <button
        type="button"
        onClick={() => set([...facts, { label: "", value: "" }])}
        disabled={atCap}
        className="rounded-ui border border-ui-border-strong bg-surface font-medium px-4 py-2.5 font-sans text-sm text-ui-text disabled:opacity-50 min-h-11 transition duration-100 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
      >
        + Add a fact
      </button>
      {atCap && (
        <p className="text-xs text-ui-subtle">
          Up to {BLOCK_LIMITS.quickFacts.uiRows} facts in the app.
        </p>
      )}
    </div>
  );
}
