"use client";

import React, { useState, useEffect, useMemo, useRef } from "react";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import AutosaveTextField from "@/components/ui/autosave/AutosaveTextField";
import AddSectionForm from "./AddSectionForm";
import ThemeSelector from "./ThemeSelector";
import SectionEditor from "./SectionEditor";
import TripChecksPanel from "./TripChecksPanel";
import { FONT_PAIRINGS, resolveFontPairing } from "@/lib/theme/font-pairings";
import LookPicker, { type LookPatch } from "@/components/theme/LookPicker";

// ============================================
// TYPES
// ============================================

export interface TravelLeg {
  id: number;
  segmentId: number;
  legOrder: number;
  travelMode: string;
  origin: string | null;
  destination: string | null;
  departureAt: string | null;
  arrivalAt: string | null;
  originTimezone: string | null;
  destinationTimezone: string | null;
  operator: string | null;
  identifier: string | null;
  reference: string | null;
}

export interface Segment {
  id: number;
  dayId: number;
  type: "activity" | "travel" | "meal" | "free_day";
  startTime: string | null;
  endTime: string | null;
  title: string;
  location: string | null;
  instructions: string | null;
  confirmation: string | null;
  referenceType: string | null;
  referenceLabel: string | null;
  departureAirport: string | null;
  arrivalAirport: string | null;
  departureDatetime: string | null;
  arrivalDatetime: string | null;
  airline: string | null;
  flightNumber: string | null;
  isHighlighted: boolean | null;
  manualPosition: number | null;
  imagePath: string | null;
  imageAlt: string | null;
  legs?: TravelLeg[];
}

export interface ItineraryBlock {
  id: number;
  itineraryId: number;
  sectionId: number | null;
  dayId: number | null;
  blockType: string;
  slot: string;
  position: number | null;
  imageUrl: string | null;
  imageAlt: string | null;
  textContent: string | null;
  variant: string | null;
  size: string;
  paletteOverride: string | null;
}

export interface Day {
  id: number;
  sectionId: number;
  date: string;
  dayNumber: number;
  title: string | null;
  notes: string | null;
  orderMode: string;
  segments: Segment[];
  blocks?: ItineraryBlock[];
}

export interface Stay {
  id: number;
  sectionId: number;
  hotelName: string;
  address: string | null;
  checkInDate: string;
  checkOutDate: string;
  checkInTime: string | null;
  checkOutTime: string | null;
  notes: string | null;
  kind: string;
  cruiseLine: string | null;
  cabin: string | null;
  deck: string | null;
  embarkPort: string | null;
  disembarkPort: string | null;
  resortBrand: string | null;
  mealPlan: string | null;
  transfersIncluded: boolean | null;
  transfersNote: string | null;
  portsList: string | null;
  imagePath: string | null;
  imageAlt: string | null;
}

export interface Section {
  id: number;
  itineraryId: number;
  title: string;
  baseCity: string | null;
  startDate: string | null;
  endDate: string | null;
  position: number;
  themePresetOverride: string | null;
  timezone: string | null;
  days: Day[];
  stays: Stay[];
}

export interface Itinerary {
  id: number;
  portalId: number;
  title: string;
  themePreset: string | null;
  fontPairing: string | null;
  timezone: string | null;
  themePack: string | null;
  themeArt: string | null;
  /** Content version (bumped by DB triggers on every child write). */
  revision?: number;
  sections: Section[];
}

// ============================================
// CONFLICT-SAFE SAVING (Risky fix #1)
// ============================================
//
// Desktop saves send the itinerary revision they are based on; the
// server rejects a stale save 409 stale_edit instead of silently
// overwriting a phone edit (mirrors /api/m). Saves are queued one at a
// time so two autosave fields can't race each other's baseline, and
// each success advances the baseline from the response's
// itineraryRevision. On a stale_edit the guard throws (autosave fields
// keep their browser draft and show their error state) and the editor
// shows the reload banner — same pattern as the post editor.
export interface ItinerarySaveGuard {
  patch: (url: string, data: Record<string, unknown>) => Promise<Response>;
}

export const STALE_EDIT_MESSAGE =
  "This trip changed on another device. Reload to see the latest.";

export interface PortalBounds {
  departureDate: string | null;
  returnDate: string | null;
}

// ============================================
// MAIN EDITOR
// ============================================

interface ItineraryEditorProps {
  portalId: number;
  itineraryId: number;
}

export default function ItineraryEditor({
  portalId,
  itineraryId,
}: ItineraryEditorProps) {
  const [itinerary, setItinerary] = useState<Itinerary | null>(null);
  const [portalBounds, setPortalBounds] = useState<PortalBounds>({
    departureDate: null,
    returnDate: null,
  });
  const [isLoading, setIsLoading] = useState(true);
  const [showAddSection, setShowAddSection] = useState(false);
  const [themePacksOn, setThemePacksOn] = useState(false);

  // Conflict guard state (Risky fix #1): the revision our edits are
  // based on, advanced by every successful save; once a save 409s the
  // editor is stale and further saves stop until reload.
  const revisionRef = useRef<number | null>(null);
  const conflictRef = useRef(false);
  const [conflict, setConflict] = useState(false);
  const saveQueueRef = useRef<Promise<unknown>>(Promise.resolve());

  const saveGuard = useMemo<ItinerarySaveGuard>(
    () => ({
      patch(url, data) {
        const run = async (): Promise<Response> => {
          if (conflictRef.current) throw new Error(STALE_EDIT_MESSAGE);
          const rev = revisionRef.current;
          const body = rev != null ? { ...data, expectedRevision: rev } : data;
          const res = await fetch(url, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          });
          if (res.status === 409) {
            const j = await res
              .clone()
              .json()
              .catch(() => null);
            if (j?.code === "stale_edit") {
              conflictRef.current = true;
              setConflict(true);
              throw new Error(STALE_EDIT_MESSAGE);
            }
            return res;
          }
          if (res.ok) {
            const j = await res
              .clone()
              .json()
              .catch(() => null);
            if (typeof j?.itineraryRevision === "number") {
              revisionRef.current = j.itineraryRevision;
            }
          }
          return res;
        };
        const p = saveQueueRef.current.then(run, run);
        saveQueueRef.current = p.catch(() => {});
        return p;
      },
    }),
    []
  );

  async function fetchItinerary() {
    const res = await fetch(`/api/itineraries/${itineraryId}`);
    const data = await res.json();
    if (typeof data.itinerary?.revision === "number") {
      revisionRef.current = data.itinerary.revision;
    }
    setItinerary(data.itinerary);
    setThemePacksOn(data.themePacksEnabled === true);
    if (data.portal) {
      setPortalBounds({
        departureDate: data.portal.departureDate ?? null,
        returnDate: data.portal.returnDate ?? null,
      });
    }
    setIsLoading(false);
  }

  useEffect(() => {
    fetchItinerary();
  }, [itineraryId]);

  async function updateTitle(title: string) {
    // Autosave onSave: a stale_edit throw keeps the browser draft and
    // shows the field's error state; the banner explains the reload.
    await saveGuard.patch(`/api/itineraries/${itineraryId}`, { title });
  }

  async function updateTheme(themePreset: string | null) {
    try {
      await saveGuard.patch(`/api/itineraries/${itineraryId}`, { themePreset });
    } catch {
      return; // conflict banner is showing; don't refetch over it
    }
    fetchItinerary();
  }

  async function updateFontPairing(fontPairing: string | null) {
    try {
      await saveGuard.patch(`/api/itineraries/${itineraryId}`, { fontPairing });
    } catch {
      return;
    }
    fetchItinerary();
  }

  async function updateLook(patch: LookPatch) {
    try {
      await saveGuard.patch(`/api/itineraries/${itineraryId}`, { ...patch });
    } catch {
      return;
    }
    fetchItinerary();
  }

  async function updateTimezone(timezone: string | null) {
    try {
      await saveGuard.patch(`/api/itineraries/${itineraryId}`, { timezone });
    } catch {
      return;
    }
    fetchItinerary();
  }

  async function deleteSection(sectionId: number) {
    if (!confirm("Delete this section and all its days/stays?")) return;
    await fetch(`/api/sections/${sectionId}`, { method: "DELETE" });
    fetchItinerary();
  }

  // Section reorder (parity fix slice D): same writer as /m.
  async function moveSection(sectionId: number, direction: "up" | "down") {
    if (!itinerary) return;
    const ids = itinerary.sections.map((s) => s.id);
    const idx = ids.indexOf(sectionId);
    const swap = direction === "up" ? idx - 1 : idx + 1;
    if (idx < 0 || swap < 0 || swap >= ids.length) return;
    const next = [...ids];
    [next[idx], next[swap]] = [next[swap], next[idx]];
    await fetch(`/api/itineraries/${itineraryId}/sections/order`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orderedIds: next }),
    });
    fetchItinerary();
  }

  // Recently removed (parity fix slice D): desktop mirror of the
  // phone's tombstone restore — same list, same 7-day window.
  const [removed, setRemoved] = useState<
    Array<{ tombstoneId: number; kind: string; label: string; removedAt: string | null }>
  >([]);

  async function fetchRemoved() {
    try {
      const res = await fetch(`/api/itineraries/${itineraryId}/removed`);
      if (res.ok) {
        const data = await res.json();
        setRemoved(data.removed ?? []);
      }
    } catch {}
  }

  useEffect(() => {
    fetchRemoved();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itineraryId, itinerary?.sections]);

  async function restoreRemoved(tombstoneId: number) {
    await fetch(`/api/itineraries/${itineraryId}/removed/${tombstoneId}/restore`, {
      method: "POST",
    });
    fetchItinerary();
    fetchRemoved();
  }

  if (isLoading) return <p className="text-gray-500">Loading...</p>;
  if (!itinerary) return <p className="text-gray-500">Itinerary not found.</p>;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2 sm:gap-4 flex-1 w-full min-w-0">
          <a href={`/admin/portals/${portalId}/itinerary`}>
            <Button variant="ghost">← Back</Button>
          </a>
          <div className="flex-1 min-w-0">
            <AutosaveTextField
              value={itinerary.title}
              onSave={updateTitle}
              draftKey={`itinerary:${itineraryId}:title`}
              placeholder="Itinerary title"
            />
          </div>
        </div>
        <div className="flex gap-3 shrink-0">
          <a
            href={`/admin/portals/${portalId}/itinerary/${itineraryId}/preview`}
            target="_blank"
            rel="noopener noreferrer"
          >
            <Button variant="ghost">Preview ↗</Button>
          </a>
          <Button onClick={() => setShowAddSection(!showAddSection)}>
            {showAddSection ? "Cancel" : "+ Add Section"}
          </Button>
        </div>
      </div>

      {/* Conflict banner (Risky fix #1): a save was rejected because
          the trip changed on another device. Drafts stay in this
          browser; reloading shows the latest. */}
      {conflict && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3">
          <p className="font-medium text-amber-900">
            This trip changed on another device
          </p>
          <p className="text-sm text-amber-800 mt-1">
            Saving is paused so nothing gets overwritten. Your unsaved
            words are kept in this browser — reload to see the latest.
          </p>
          <div className="flex gap-3 mt-3">
            <Button size="sm" onClick={() => window.location.reload()}>
              Reload to see the latest
            </Button>
          </div>
        </div>
      )}

      {/* Look (theme pack) — hidden entirely when the kill switch
          is off, so Classic stays the only look she can pick. */}
      {themePacksOn && (
        <Card>
          <LookPicker
            themePack={itinerary.themePack}
            themeArt={itinerary.themeArt}
            onSave={updateLook}
          />
        </Card>
      )}

      {/* Theme selector */}
      <Card>
        <ThemeSelector
          label="Itinerary Theme"
          value={itinerary.themePreset}
          onChange={updateTheme}
          inheritLabel="Inherit site default"
          helperText="Applied to all sections. Sections can override individually."
        />
      </Card>

      {/* Font selector — per-itinerary pairing; clients see the
          change on the published portal as soon as it's saved. */}
      <Card>
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-2">
            Itinerary Font
          </label>
          <select
            value={itinerary.fontPairing ?? ""}
            onChange={(e) =>
              updateFontPairing(e.target.value === "" ? null : e.target.value)
            }
            className="form-control"
          >
            <option value="">Same as the site font (Settings)</option>
            {FONT_PAIRINGS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} — {p.blurb}
              </option>
            ))}
          </select>
          {itinerary.fontPairing && (
            <p
              className="mt-3 text-lg text-gray-700"
              style={{
                fontFamily: `var(--font-display-${itinerary.fontPairing})`,
              }}
            >
              This trip in {resolveFontPairing(itinerary.fontPairing).name} —
              Cancún awaits.
            </p>
          )}
          <p className="mt-2 text-xs text-gray-500">
            Applies to this itinerary only, including after it's published —
            change it any time and clients see the new font right away.
          </p>
        </div>
      </Card>

      {/* Timezone selector */}
      <Card>
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-2">
            Trip Timezone
          </label>
          <select
            value={itinerary.timezone ?? ""}
            onChange={(e) =>
              updateTimezone(e.target.value === "" ? null : e.target.value)
            }
            className="w-full px-3 py-2 border border-gray-200 rounded text-sm"
          >
            <option value="">Auto — derive from first travel leg (falls back to UTC)</option>
            {typeof Intl !== "undefined" && "supportedValuesOf" in Intl
              ? (Intl as any).supportedValuesOf("timeZone").map((tz: string) => (
                  <option key={tz} value={tz}>
                    {tz}
                  </option>
                ))
              : ["UTC", "America/Toronto", "America/Vancouver", "Europe/London", "Europe/Paris", "Asia/Tokyo"].map((tz) => (
                  <option key={tz} value={tz}>
                    {tz}
                  </option>
                ))}
          </select>
          <p className="text-xs text-gray-500 mt-1">
            Default timezone for the trip. Sections can override. Used when computing "today" for the Day by Day tile. New trips start on America/Toronto (home); left blank, it falls back to UTC.
          </p>
        </div>
      </Card>

      {/* Add Section Form */}
      {showAddSection && (
        <AddSectionForm
          itineraryId={itineraryId}
          onSaved={() => {
            setShowAddSection(false);
            fetchItinerary();
          }}
          onCancel={() => setShowAddSection(false)}
        />
      )}

      {/* Trip checks — advisory accuracy warnings, never blocking */}
      <TripChecksPanel sections={itinerary.sections} />

      {/* Recently removed — 7-day restore, same as the phone */}
      {removed.length > 0 && (
        <Card>
          <h3 className="font-medium text-sm text-gray-700 mb-2">
            Recently removed ({removed.length})
          </h3>
          <p className="text-xs text-gray-500 mb-3">
            Removed items can be brought back for 7 days.
          </p>
          <div className="space-y-2">
            {removed.map((r) => (
              <div
                key={r.tombstoneId}
                className="flex items-center justify-between border border-gray-100 rounded-lg px-3 py-2"
              >
                <span className="text-sm">
                  {r.label}
                  <span className="text-xs text-gray-400 ml-2">
                    {r.kind === "stay" ? "Stay" : "Plan item"}
                  </span>
                </span>
                <Button size="sm" variant="ghost" onClick={() => restoreRemoved(r.tombstoneId)}>
                  Restore
                </Button>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* Sections */}
      {itinerary.sections.length === 0 ? (
        <Card>
          <p className="text-gray-500 text-center py-8">
            No sections yet. Add your first section to get started.
          </p>
        </Card>
      ) : (
        itinerary.sections.map((section, idx) => (
          <SectionEditor
            key={section.id}
            section={section}
            portalBounds={portalBounds}
            saveGuard={saveGuard}
            onChanged={fetchItinerary}
            onDelete={() => deleteSection(section.id)}
            index={idx}
            total={itinerary.sections.length}
            onMove={(dir) => moveSection(section.id, dir)}
          />
        ))
      )}
    </div>
  );
}
