import React from "react";
import type { LucideIcon } from "lucide-react";
import { IconBadge, type IconBadgeTone } from "./IconBadge";
import { ListRow } from "./ListRow";

/*
 * UI round 2 (2026-12-01) — one settings row: 40px well, label,
 * current value as the subtitle (state visible without opening
 * anything), chevron. Thin wrapper over ListRow so the settings
 * hubs share one named pattern.
 */

interface SettingsRowProps {
  href: string;
  icon: LucideIcon;
  tone?: IconBadgeTone;
  title: string;
  /** Current value, shown under the label. */
  value?: string;
}

export function SettingsRow({ href, icon, tone = "brand", title, value }: SettingsRowProps) {
  return (
    <ListRow
      href={href}
      title={title}
      subtitle={value}
      leading={<IconBadge icon={icon} tone={tone} />}
      chevron
    />
  );
}
