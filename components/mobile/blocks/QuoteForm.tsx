"use client";

// Quote sheet form: quote text + author.

import React from "react";
import { BLOCK_LIMITS } from "@/lib/blocks/limits";

export default function QuoteForm({
  data,
  onChange,
}: {
  data: Record<string, unknown>;
  onChange: (next: Record<string, unknown>) => void;
  onBusyChange?: (busy: boolean) => void;
}) {
  const text = typeof data.text === "string" ? data.text : "";
  const author = typeof data.author === "string" ? data.author : "";

  return (
    <div className="space-y-4">
      <div>
        <label htmlFor="quote-text" className="font-sans text-sm font-medium text-ui-text block mb-1">
          Quote
        </label>
        <textarea
          id="quote-text"
          value={text}
          onChange={(e) => onChange({ ...data, text: e.target.value })}
          placeholder="Quote text…"
          maxLength={BLOCK_LIMITS.quote.text}
          autoFocus
          className="w-full border border-ui-border-strong rounded-ui px-3 py-2.5 font-sans text-base text-ui-text bg-surface focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary min-h-[120px]"
        />
      </div>
      <div>
        <label htmlFor="quote-author" className="font-sans text-sm font-medium text-ui-text block mb-1">
          Who said it
        </label>
        <input
          id="quote-author"
          type="text"
          value={author}
          onChange={(e) => onChange({ ...data, author: e.target.value })}
          placeholder="Author"
          maxLength={BLOCK_LIMITS.quote.author}
          className="w-full border border-ui-border-strong rounded-ui px-3 py-2.5 font-sans text-base text-ui-text bg-surface focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary"
        />
      </div>
    </div>
  );
}
