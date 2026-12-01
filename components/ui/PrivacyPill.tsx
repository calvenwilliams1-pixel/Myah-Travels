import React from "react";
import { Eye, Lock } from "lucide-react";
import { Icon } from "./Icon";

/*
 * UI round 2 (2026-12-01) — the portal privacy boundary, said out
 * loud at the top of the two screens she mixes up: the notepad is
 * private (warm tint, lock), the wall is client-visible (green
 * tint, eye). One pill, two states, never both on one screen.
 */

export function PrivacyPill({ variant }: { variant: "private" | "visible" }) {
  const priv = variant === "private";
  return (
    <p
      className={`mb-3 inline-flex items-center gap-2 rounded-full px-3 py-1 font-sans text-ui-secondary font-medium ${
        priv ? "bg-amber-50 text-amber-700" : "bg-emerald-50 text-emerald-700"
      }`}
    >
      <Icon icon={priv ? Lock : Eye} size={16} />
      {priv ? "Private — only you see this" : "Visible to clients"}
    </p>
  );
}
