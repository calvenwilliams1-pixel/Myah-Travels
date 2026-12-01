"use client";

import React, { useEffect, useState } from "react";
import { Sparkles, X } from "lucide-react";
import { Icon } from "@/components/ui/Icon";
import { IconButton } from "@/components/ui/IconButton";

/**
 * One-line "what changed" notes for staged UI releases. Shows the
 * NEWEST unseen note only (never a stack of banners), once, until
 * dismissed (localStorage per note). Dismissing marks every older
 * note seen too, so Myah is never greeted by a backlog.
 *
 * Entry 0 is the 2026-11-30 polish release (Cal's approved line,
 * original storage key). UI round 2 adds one entry per drop.
 */
const NOTES: { key: string; message: string }[] = [
  {
    key: "mct:newlook:2026-11-30",
    message: "The app has a new look. Everything is in the same place.",
  },
  {
    key: "mct:uiround2:drop1",
    message: "The app got a small tidy-up. Everything is in the same place.",
  },
  {
    key: "mct:uiround2:drop2",
    message: "Lists and photos got a fresher look. Everything is in the same place.",
  },
  {
    key: "mct:uiround2:drop3",
    message: "The app now fits your tablet better. Everything is in the same place.",
  },
];

export default function NewLookNote() {
  const [visible, setVisible] = useState<number | null>(null);

  useEffect(() => {
    try {
      for (let i = NOTES.length - 1; i >= 0; i -= 1) {
        if (!window.localStorage.getItem(NOTES[i].key)) {
          setVisible(i);
          return;
        }
      }
    } catch {
      // storage unavailable (private mode) — stay hidden rather than nag
    }
  }, []);

  if (visible === null) return null;

  function dismiss() {
    const upto = visible;
    if (upto === null) return;
    try {
      for (let i = 0; i <= upto; i += 1) {
        window.localStorage.setItem(NOTES[i].key, "1");
      }
    } catch {
      // ignore — hiding for this session is enough
    }
    setVisible(null);
  }

  return (
    <div
      role="status"
      className="flex items-center gap-3 rounded-ui-lg bg-surface border border-ui-border shadow-card px-4 py-2 mb-4"
    >
      <Icon icon={Sparkles} size={20} className="text-[var(--color-primary-text)] shrink-0" />
      <p className="flex-1 font-sans text-ui-secondary text-ui-text">
        {NOTES[visible].message}
      </p>
      <IconButton icon={X} label="Dismiss" onClick={dismiss} className="-mr-2" />
    </div>
  );
}
