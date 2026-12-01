"use client";

import React, { useMemo, useState } from "react";
import { TIMEZONE_GROUPS } from "@/lib/itineraries/timezones";
import { INPUT_CLASSES, LABEL_CLASSES, SELECT_CLASSES } from "@/components/ui/Field";

/**
 * Curated timezone picker for /m (parity fix slice D): the same
 * grouped IANA list the desktop uses (lib/itineraries/timezones),
 * with a search box so she never scrolls 400 zones. Never free
 * text — only real zones can be picked.
 */
export default function TimezonePicker({
  label,
  value,
  onChange,
  inheritLabel,
  helperText,
}: {
  label: string;
  value: string | null;
  onChange: (value: string | null) => void;
  inheritLabel: string;
  helperText?: string;
}) {
  const [search, setSearch] = useState("");

  const groups = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return TIMEZONE_GROUPS;
    return TIMEZONE_GROUPS.map((g) => ({
      region: g.region,
      zones: g.zones.filter((z) => z.toLowerCase().includes(q)),
    })).filter((g) => g.zones.length > 0);
  }, [search]);

  // Keep the current value selectable even when the search hides it.
  const valueVisible =
    !value || groups.some((g) => g.zones.includes(value));

  return (
    <div className="mb-3">
      <label className={LABEL_CLASSES}>{label}</label>
      <input
        type="text"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        placeholder="Search — try Tokyo or Toronto"
        className={`${INPUT_CLASSES} mb-2`}
        aria-label="Search timezones"
      />
      <select
        value={value ?? ""}
        onChange={(e) => onChange(e.target.value === "" ? null : e.target.value)}
        className={SELECT_CLASSES}
        aria-label={label}
      >
        <option value="">{inheritLabel}</option>
        {!valueVisible && value && <option value={value}>{value}</option>}
        {groups.map((g) => (
          <optgroup key={g.region} label={g.region}>
            {g.zones.map((tz) => (
              <option key={tz} value={tz}>
                {tz.replace(/_/g, " ")}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
      {helperText && (
        <p className="mt-1 font-sans text-ui-caption text-ui-muted">{helperText}</p>
      )}
    </div>
  );
}
