"use client";

import React, { useEffect, useState } from "react";
import { Sparkles, X } from "lucide-react";
import { Icon } from "@/components/ui/Icon";
import { IconButton } from "@/components/ui/IconButton";

/**
 * One-line note for the 2026-11-30 UI polish release. Shows once on
 * first open after the release, never again after dismiss
 * (localStorage). Copy is exactly Cal's approved line.
 */
const STORAGE_KEY = "mct:newlook:2026-11-30";

export default function NewLookNote() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    try {
      if (!window.localStorage.getItem(STORAGE_KEY)) setVisible(true);
    } catch {
      // storage unavailable (private mode) — stay hidden rather than nag
    }
  }, []);

  if (!visible) return null;

  function dismiss() {
    try {
      window.localStorage.setItem(STORAGE_KEY, "1");
    } catch {
      // ignore — hiding for this session is enough
    }
    setVisible(false);
  }

  return (
    <div
      role="status"
      className="flex items-center gap-2.5 rounded-ui-lg bg-surface border border-ui-border shadow-card px-3 py-2 mb-4"
    >
      <Icon icon={Sparkles} size={20} className="text-[var(--color-primary-text)] shrink-0" />
      <p className="flex-1 font-sans text-sm text-ui-text">
        The app has a new look. Everything is in the same place.
      </p>
      <IconButton icon={X} label="Dismiss" onClick={dismiss} className="-mr-2" />
    </div>
  );
}
