"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown, ChevronUp, MapPin, Plus } from "lucide-react";
import { Icon } from "@/components/ui/Icon";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { EmptyState } from "@/components/ui/EmptyState";
import SectionSheet, { type SectionCardData } from "./SectionSheet";

function fmtDate(iso: string | null): string {
  if (!iso) return "";
  return new Date(iso + "T12:00:00").toLocaleDateString("en-CA", {
    month: "short",
    day: "numeric",
  });
}

/**
 * "Parts of the trip" (sections) on the /m trip hub — parity fix
 * slice D. One card per section with its city, dates, and what's
 * in it; tap to edit. Days and stays land in a section by their
 * dates, the same rule the phone already uses.
 */
export default function SectionsSection({ itineraryId }: { itineraryId: number }) {
  const router = useRouter();
  const [sections, setSections] = useState<SectionCardData[] | null>(null);
  const [sheet, setSheet] = useState<{ section?: SectionCardData } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/m/itineraries/${itineraryId}/sections`, {
        headers: { Accept: "application/json" },
      });
      if (res.ok) {
        const data = (await res.json()) as { sections: SectionCardData[] };
        setSections(data.sections ?? []);
      }
    } catch {}
  }, [itineraryId]);

  useEffect(() => {
    load();
  }, [load]);

  function refresh() {
    setSheet(null);
    load();
    router.refresh();
  }

  async function move(index: number, direction: "up" | "down") {
    if (!sections) return;
    const swap = direction === "up" ? index - 1 : index + 1;
    if (swap < 0 || swap >= sections.length) return;
    const ids = sections.map((s) => s.id);
    const next = [...ids];
    [next[index], next[swap]] = [next[swap], next[index]];
    setError(null);
    try {
      const res = await fetch(`/api/m/itineraries/${itineraryId}/sections/order`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderedIds: next, expectedIds: ids }),
      });
      if (res.ok) {
        const data = (await res.json()) as { sections: SectionCardData[] };
        setSections(data.sections ?? []);
        router.refresh();
      } else {
        setError("Couldn't move it. This trip may have changed — reopen it and try again.");
        load();
      }
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    }
  }

  return (
    <div>
      <SectionHeader
        trailing={
          <button
            type="button"
            onClick={() => setSheet({})}
            className="font-sans text-ui-secondary font-medium text-[var(--color-primary-text)] min-h-11 inline-flex items-center gap-1 rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <Icon icon={Plus} size={16} /> Add part
          </button>
        }
      >
        Parts of the trip
      </SectionHeader>

      {sections === null ? (
        <p className="font-sans text-ui-secondary text-ui-muted px-1">Loading…</p>
      ) : sections.length === 0 ? (
        <EmptyState icon={MapPin} title="No parts yet. Add the first one to start planning." />
      ) : (
        <div className="space-y-2">
          {sections.map((s, i) => (
            <div
              key={s.id}
              className="bg-surface border border-ui-border rounded-ui shadow-card flex items-stretch"
            >
              <button
                type="button"
                onClick={() => setSheet({ section: s })}
                className="flex-1 text-left p-3 transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-ui"
              >
                <p className="font-sans font-medium text-ui-text">{s.title}</p>
                <p className="font-sans text-ui-caption text-ui-muted mt-1">
                  {[
                    s.baseCity,
                    s.startDate && s.endDate
                      ? `${fmtDate(s.startDate)} – ${fmtDate(s.endDate)}`
                      : null,
                    `${s.dayCount} day${s.dayCount === 1 ? "" : "s"}`,
                    `${s.stayCount} stay${s.stayCount === 1 ? "" : "s"}`,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </button>
              {sections.length > 1 && (
                <div className="flex flex-col justify-center pr-1">
                  <button
                    type="button"
                    aria-label={`Move ${s.title} up`}
                    disabled={i === 0}
                    onClick={() => move(i, "up")}
                    className="min-h-11 min-w-11 inline-flex items-center justify-center text-ui-muted disabled:opacity-30 rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  >
                    <Icon icon={ChevronUp} size={18} />
                  </button>
                  <button
                    type="button"
                    aria-label={`Move ${s.title} down`}
                    disabled={i === sections.length - 1}
                    onClick={() => move(i, "down")}
                    className="min-h-11 min-w-11 inline-flex items-center justify-center text-ui-muted disabled:opacity-30 rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  >
                    <Icon icon={ChevronDown} size={18} />
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {error && (
        <p className="rounded-ui bg-ui-danger-bg border border-ui-danger/20 text-ui-danger text-ui-secondary px-3 py-2 mt-3">
          {error}
        </p>
      )}

      {sheet && (
        <SectionSheet
          itineraryId={itineraryId}
          section={sheet.section}
          onClose={() => setSheet(null)}
          onSaved={refresh}
          onRemoved={refresh}
        />
      )}
    </div>
  );
}
