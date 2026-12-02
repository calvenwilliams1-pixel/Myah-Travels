"use client";

import React, { useState } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import AutosaveTextField from "@/components/ui/autosave/AutosaveTextField";
import AddSegmentForm from "./AddSegmentForm";
import SegmentsEditor from "./SegmentsEditor";
import BlockList from "./BlockList";
import BulkAddForm from "./BulkAddForm";
import type { Day, ItinerarySaveGuard } from "./ItineraryEditor";

interface DaysEditorProps {
  sectionId: number;
  days: Day[];
  saveGuard: ItinerarySaveGuard;
  onChanged: () => void;
  itineraryId: number;
}

export default function DaysEditor({
  sectionId,
  days,
  saveGuard,
  onChanged,
  itineraryId,
}: DaysEditorProps) {
  if (days.length === 0) {
    return (
      <p className="text-xs text-gray-500 pl-2">
        No days added yet.
      </p>
    );
  }

  return (
    <div className="space-y-3">
      {days.map((day) => (
        <DayRow key={day.id} day={day} saveGuard={saveGuard} onChanged={onChanged} itineraryId={itineraryId} />
      ))}
    </div>
  );
}

function DayRow({
  day,
  saveGuard,
  onChanged,
  itineraryId,
}: {
  day: Day;
  saveGuard: ItinerarySaveGuard;
  onChanged: () => void;
  itineraryId: number;
}) {
  const [showAddSegment, setShowAddSegment] = useState(false);
  const [showBulkAdd, setShowBulkAdd] = useState(false);

  async function update(data: Partial<Day>) {
    await saveGuard.patch(`/api/days/${day.id}`, { ...data });
  }

  async function remove() {
    if (!confirm("Delete this day and all its segments?")) return;
    await fetch(`/api/days/${day.id}`, { method: "DELETE" });
    onChanged();
  }

  function formatDate(dateStr: string): string {
    try {
      return new Date(dateStr + "T00:00:00").toLocaleDateString("en-US", {
        weekday: "short",
        month: "short",
        day: "numeric",
      });
    } catch {
      return dateStr;
    }
  }

  return (
    <div className="border-l-2 border-gray-200 pl-3 space-y-2">
      {/* Day header */}
      <div className="flex items-center gap-3 flex-wrap">
        <span className="text-xs font-semibold text-gray-500 uppercase tracking-wide">
          Day {day.dayNumber}
        </span>
        <span className="text-xs text-gray-500 bg-gray-100 px-2 py-0.5 rounded">
          {formatDate(day.date)}
        </span>
        <div className="flex-1 min-w-[200px]">
          <AutosaveTextField
            value={day.title || ""}
            onSave={(v) => update({ title: v })}
            draftKey={`day:${day.id}:title`}
            placeholder="Day title (optional) — e.g., Arrival Day"
          />
        </div>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            setShowAddSegment(!showAddSegment);
            if (showBulkAdd) setShowBulkAdd(false);
          }}
        >
          {showAddSegment ? "Cancel" : "+ Segment"}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            setShowBulkAdd(!showBulkAdd);
            if (showAddSegment) setShowAddSegment(false);
          }}
        >
          {showBulkAdd ? "Cancel" : "Bulk add"}
        </Button>
        <button
          onClick={async () => {
            const res = await fetch(`/api/days/${day.id}/duplicate`, { method: "POST" });
            if (res.ok) onChanged();
          }}
          className="text-xs text-gray-500 hover:text-gray-700 px-2"
          title="Duplicate this day and its contents"
        >
          Duplicate
        </button>
        {day.orderMode === "manual" ? (
          <button
            onClick={async () => {
              await fetch(`/api/days/${day.id}/order`, { method: "DELETE" });
              onChanged();
            }}
            className="text-xs text-amber-600 hover:text-amber-800 px-2"
            title="Reset segments to time-derived order"
          >
            Reset order
          </button>
        ) : (
          <button
            onClick={async () => {
              // Enabling manual: seed positions from current order by sending
              // the current ID sequence.
              const ids = day.segments.map((s) => s.id);
              await fetch(`/api/days/${day.id}/order`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ segmentIds: ids }),
              });
              onChanged();
            }}
            className="text-xs text-gray-500 hover:text-gray-700 px-2"
            title="Enable manual ordering for this day's segments"
          >
            Manual order
          </button>
        )}
        <button
          onClick={remove}
          className="inline-flex h-11 w-11 items-center justify-center text-red-500 hover:text-red-700"
          aria-label="Delete day"
        >
          <Icon icon={X} size={16} />
        </button>
      </div>

      {/* Add segment form */}
      {showAddSegment && (
        <AddSegmentForm
          dayId={day.id}
          dayDate={day.date}
          onSaved={() => {
            setShowAddSegment(false);
            onChanged();
          }}
          onCancel={() => setShowAddSegment(false)}
        />
      )}

      {/* Bulk add form */}
      {showBulkAdd && (
        <BulkAddForm
          dayId={day.id}
          dayDate={day.date}
          onSaved={() => {
            setShowBulkAdd(false);
            onChanged();
          }}
          onCancel={() => setShowBulkAdd(false)}
        />
      )}

      {/* Segments list */}
      <SegmentsEditor
        dayId={day.id}
        itineraryId={itineraryId}
        segments={day.segments}
        orderMode={day.orderMode}
        saveGuard={saveGuard}
        onChanged={onChanged}
      />

      {/* Graphic blocks */}
      <BlockList
        itineraryId={itineraryId}
        dayId={day.id}
        blocks={day.blocks ?? []}
        onChanged={onChanged}
      />
    </div>
  );
}
