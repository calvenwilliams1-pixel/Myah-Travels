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
        <label htmlFor="quote-text" className="text-sm font-medium text-gray-700 block mb-1">
          Quote
        </label>
        <textarea
          id="quote-text"
          value={text}
          onChange={(e) => onChange({ ...data, text: e.target.value })}
          placeholder="Quote text…"
          maxLength={BLOCK_LIMITS.quote.text}
          autoFocus
          className="w-full border border-gray-300 rounded-lg px-3 py-2.5 text-base min-h-[120px]"
        />
      </div>
      <div>
        <label htmlFor="quote-author" className="text-sm font-medium text-gray-700 block mb-1">
          Who said it
        </label>
        <input
          id="quote-author"
          type="text"
          value={author}
          onChange={(e) => onChange({ ...data, author: e.target.value })}
          placeholder="Author"
          maxLength={BLOCK_LIMITS.quote.author}
          className="w-full border border-gray-300 rounded-lg px-3 py-2.5 text-base"
        />
      </div>
    </div>
  );
}
