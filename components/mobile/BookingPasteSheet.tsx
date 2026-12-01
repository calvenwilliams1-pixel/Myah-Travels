"use client";

import React, { useState } from "react";
import { X } from "lucide-react";
import { Sheet } from "@/components/ui/Sheet";
import { IconButton } from "@/components/ui/IconButton";
import { TEXTAREA_CLASSES } from "@/components/ui/Field";
import { CTA_PRIMARY } from "@/components/ui/cta-classes";
import { parseBooking, type BookingParseResult, type ParsedBooking } from "@/lib/suggestions/parseBooking";

/**
 * Paste a booking confirmation (parity fix slice D) — the desktop
 * BookingParseForm's parser and catalog enrichment, phone-shaped.
 * The parse itself is the shared lib (parseBooking); nothing is
 * saved here — Apply hands the fields back to the open form,
 * which she checks before saving, exactly like the desktop.
 */
export default function BookingPasteSheet({
  onClose,
  onApply,
  zClass,
}: {
  onClose: () => void;
  onApply: (booking: ParsedBooking, source: BookingParseResult["source"]) => void;
  zClass?: string;
}) {
  const [raw, setRaw] = useState("");
  const [parsed, setParsed] = useState<BookingParseResult | null>(null);
  const [parsing, setParsing] = useState(false);

  async function handleParse() {
    setParsing(true);
    try {
      const result = parseBooking(raw);
      const b = result.booking;
      // Same enrichment as the desktop form: airport timezones,
      // airline name from the code, ship → cruise line.
      const fill = async (code: string | undefined, field: "leg.origin" | "leg.destination") => {
        if (!code) return undefined;
        try {
          const r = await fetch(
            "/api/suggestions/statics?field=" + encodeURIComponent(field) + "&q=" + encodeURIComponent(code)
          );
          const d = await r.json();
          const hit = (d.items || []).find(
            (it: { iata?: string }) => it.iata && it.iata.toUpperCase() === code.toUpperCase()
          );
          return hit?.timezone as string | undefined;
        } catch {
          return undefined;
        }
      };
      if (b.origin) b.originTimezone = (await fill(b.origin, "leg.origin")) ?? b.originTimezone;
      if (b.destination)
        b.destinationTimezone = (await fill(b.destination, "leg.destination")) ?? b.destinationTimezone;

      if (b.flightNumber && !b.airline) {
        const code = b.flightNumber.slice(0, 2);
        try {
          const r = await fetch(
            "/api/suggestions/statics?field=leg.operator&q=" + encodeURIComponent(code)
          );
          const d = await r.json();
          const hit = (d.items || []).find(
            (it: { iata?: string }) => it.iata && it.iata.toUpperCase() === code
          );
          if (hit?.name) b.airline = hit.name;
        } catch {
          // Catalog unreachable — the code alone still applies cleanly.
        }
      }

      if (result.source === "cruise" && b.ship) {
        try {
          const r = await fetch(
            "/api/suggestions/statics?field=stay.ship&q=" + encodeURIComponent(b.ship)
          );
          const d = await r.json();
          const hit = (d.items || []).find(
            (it: { ship?: string }) => it.ship && it.ship.toLowerCase() === b.ship!.toLowerCase()
          );
          if (hit) {
            b.ship = hit.ship;
            if (hit.line) b.cruiseLine = hit.line;
          }
        } catch {
          // Keep the parsed values as-is.
        }
      }
      setParsed(result);
    } finally {
      setParsing(false);
    }
  }

  const SOURCE_LABELS: Record<string, string> = {
    "air-canada": "Air Canada flight",
    westjet: "WestJet flight",
    "flight-generic": "Flight",
    cruise: "Cruise",
    "hotel-generic": "Hotel",
    unknown: "Couldn't read it",
  };

  const FIELD_LABELS: Record<string, string> = {
    airline: "Airline",
    flightNumber: "Flight",
    origin: "From",
    destination: "To",
    departureAt: "Departs",
    arrivalAt: "Arrives",
    reference: "Confirmation",
    hotelName: "Hotel",
    hotelAddress: "Address",
    checkInDate: "Check-in",
    checkOutDate: "Check-out",
    ship: "Ship",
    cruiseLine: "Cruise line",
    cabin: "Cabin",
    deck: "Deck",
    embarkPort: "Embark",
    disembarkPort: "Disembark",
    ports: "Ports",
  };

  return (
    <Sheet
      title="Paste a booking"
      zClass={zClass}
      trailing={<IconButton icon={X} label="Cancel" onClick={onClose} className="-mr-2" />}
      footer={
        parsed && parsed.source !== "unknown" ? (
          <button
            type="button"
            onClick={() => {
              onApply(parsed.booking, parsed.source);
              onClose();
            }}
            className={CTA_PRIMARY}
          >
            Use these details
          </button>
        ) : (
          <button
            type="button"
            disabled={!raw.trim() || parsing}
            onClick={handleParse}
            className={CTA_PRIMARY}
          >
            {parsing ? "Reading…" : "Read it"}
          </button>
        )
      }
    >
      <p className="font-sans text-ui-secondary text-ui-muted mb-3">
        Paste the confirmation email or text. The details fill the form — you check them before saving.
      </p>
      <textarea
        value={raw}
        onChange={(e) => {
          setRaw(e.target.value);
          setParsed(null);
        }}
        placeholder={"Paste your booking confirmation here.\nExample:\n\nAir Canada AC0020\nYYZ to NRT\nConfirmation: ABC123"}
        rows={7}
        className={`${TEXTAREA_CLASSES} font-mono text-ui-caption mb-3`}
      />

      {parsed && (
        <div className="mb-3">
          <p className="font-sans text-ui-secondary text-ui-text mb-2">
            Looks like: <span className="font-medium">{SOURCE_LABELS[parsed.source] ?? parsed.source}</span>
          </p>
          {parsed.source === "unknown" ? (
            <div className="rounded-ui bg-ui-warning-bg border border-ui-warning/30 px-3 py-2">
              {parsed.warnings.map((w, i) => (
                <p key={i} className="font-sans text-ui-caption text-ui-warning">
                  {w}
                </p>
              ))}
            </div>
          ) : (
            <div className="space-y-1">
              {Object.entries(parsed.booking)
                .filter(([k]) => FIELD_LABELS[k])
                .map(([k, v]) => (
                  <div key={k} className="flex gap-2 font-sans text-ui-secondary">
                    <span className="text-ui-muted w-28 shrink-0">{FIELD_LABELS[k]}</span>
                    <span className="text-ui-text">
                      {Array.isArray(v) ? v.join(", ") : String(v)}
                    </span>
                  </div>
                ))}
            </div>
          )}
        </div>
      )}
    </Sheet>
  );
}
