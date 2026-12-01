"use client";

// Full-screen post preview overlay for the phone editor (preview
// plan Slice 2). Renders a one-time snapshot of the editor state —
// including unsaved edits — with the real public components, while
// the editor stays mounted underneath so scroll and caret survive.
// Open/close is driven by the #preview hash sentinel in
// MobilePostEditor; this component is purely presentational.

import React, { useEffect } from "react";
import { createPortal } from "react-dom";
import type { BlockData, Template } from "@/types/blocks";
import PostPreviewFrame from "./PostPreviewFrame";
import { ArrowLeft } from "lucide-react";
import { Icon } from "@/components/ui/Icon";

export interface PostPreviewSnapshot {
  title: string;
  dateString: string | null;
  blocks: BlockData[] | null;
  template: Template | null;
  pillText: string;
  instagramUrl: string | null;
  youtubeUrl: string | null;
}

export default function MobilePostPreviewOverlay({
  snapshot,
  onClose,
}: {
  snapshot: PostPreviewSnapshot;
  onClose: () => void;
}) {
  // Lock body scroll while the overlay owns the screen; its own
  // scroller handles the article.
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Post preview"
      className="fixed inset-0 z-[70] bg-canvas flex flex-col overscroll-contain"
      style={{ height: "100dvh" }}
    >
      <div
        className="shrink-0 bg-surface border-b border-ui-border"
        style={{ paddingTop: "env(safe-area-inset-top)" }}
      >
        <div className="max-w-2xl mx-auto px-3 h-14 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={onClose}
            className="font-sans text-ui-secondary text-[var(--color-primary-text)] hover:underline min-h-11 flex items-center gap-1 rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <Icon icon={ArrowLeft} size={16} /> Back to editing
          </button>
          <span className="text-ui-caption font-medium rounded-full px-3 py-1 bg-black/[0.05] text-ui-muted">
            {snapshot.pillText}
          </span>
        </div>
      </div>
      <div
        className="flex-1 overflow-y-auto overscroll-contain"
        style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
      >
        <div className="max-w-2xl mx-auto px-3 py-4">
          <PostPreviewFrame
            title={snapshot.title}
            dateString={snapshot.dateString}
            blocks={snapshot.blocks}
            template={snapshot.template}
            instagramUrl={snapshot.instagramUrl}
            youtubeUrl={snapshot.youtubeUrl}
          />
        </div>
      </div>
    </div>,
    document.body
  );
}
