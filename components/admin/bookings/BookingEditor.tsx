"use client";

import React, { useState } from "react";
import { ChevronDown, ChevronUp, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { emptyReservation, type ReservationDraft } from "@/lib/bookings/prefill";
import type { BookingRow, ReservationRow } from "@/lib/bookings";

/**
 * Edit form for a booking sheet (Step A). Everything optional —
 * Myah fills what the supplier confirmation gives her and leaves
 * the rest. Pricing lives in its own clearly-labelled agent-only
 * block and never appears anywhere a client can see.
 */

type EditableReservation = ReservationDraft & { id: number | null; _key: string };

let tempCounter = 0;
function toEditable(r: ReservationRow): EditableReservation {
  return {
    id: r.id,
    _key: `res-${r.id}`,
    supplierName: r.supplierName,
    confirmationNumber: r.confirmationNumber,
    productType: r.productType,
    departDate: r.departDate,
    departTime: r.departTime,
    departCity: r.departCity,
    returnDate: r.returnDate,
    returnTime: r.returnTime,
    returnCity: r.returnCity,
    propertyName: r.propertyName,
    roomServiceText: r.roomServiceText,
    flightDetails: r.flightDetails,
    remarks: r.remarks,
    publishedFare: r.publishedFare,
    sellingFare: r.sellingFare,
    taxAmount: r.taxAmount,
    commission: r.commission,
  };
}

function newEditable(): EditableReservation {
  tempCounter += 1;
  return { ...emptyReservation(), id: null, _key: `new-${tempCounter}` };
}

interface BookingEditorProps {
  booking: BookingRow;
  reservations: ReservationRow[];
  onSaved: () => void;
  onCancel: () => void;
}

export default function BookingEditor({
  booking,
  reservations,
  onSaved,
  onCancel,
}: BookingEditorProps) {
  const [bookedBy, setBookedBy] = useState(booking.bookedBy);
  const [clientName, setClientName] = useState(booking.clientName ?? "");
  const [paxNames, setPaxNames] = useState(booking.paxNames ?? "");
  const [tripStart, setTripStart] = useState(booking.tripStart ?? "");
  const [tripEnd, setTripEnd] = useState(booking.tripEnd ?? "");
  const [items, setItems] = useState<EditableReservation[]>(() => reservations.map(toEditable));
  const [isSaving, setIsSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function patchItem(key: string, patch: Partial<EditableReservation>) {
    setItems((prev) => prev.map((r) => (r._key === key ? { ...r, ...patch } : r)));
  }

  function moveItem(key: string, dir: -1 | 1) {
    setItems((prev) => {
      const idx = prev.findIndex((r) => r._key === key);
      const swap = idx + dir;
      if (idx < 0 || swap < 0 || swap >= prev.length) return prev;
      const next = [...prev];
      [next[idx], next[swap]] = [next[swap], next[idx]];
      return next;
    });
  }

  function num(value: string): number | null {
    if (value.trim() === "") return null;
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }

  // Trim-or-null, applied ONLY when a value is committed (save
  // payload, header display) — never on keystrokes, or the space
  // between words is eaten while typing ("Air Canada" would
  // become "AirCanada").
  function str(value: string | null | undefined): string | null {
    if (typeof value !== "string") return null;
    const t = value.trim();
    return t ? t : null;
  }

  async function handleSave() {
    setIsSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/bookings/${booking.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          bookedBy: bookedBy.trim() || "Myah",
          clientName: str(clientName),
          paxNames: str(paxNames),
          tripStart: str(tripStart),
          tripEnd: str(tripEnd),
          reservations: items.map((r) => ({
            id: r.id,
            supplierName: str(r.supplierName),
            confirmationNumber: str(r.confirmationNumber),
            productType: str(r.productType),
            departDate: str(r.departDate),
            departTime: str(r.departTime),
            departCity: str(r.departCity),
            returnDate: str(r.returnDate),
            returnTime: str(r.returnTime),
            returnCity: str(r.returnCity),
            propertyName: str(r.propertyName),
            roomServiceText: str(r.roomServiceText),
            flightDetails: str(r.flightDetails),
            remarks: str(r.remarks),
            publishedFare: r.publishedFare,
            sellingFare: r.sellingFare,
            taxAmount: r.taxAmount,
            commission: r.commission,
          })),
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(typeof data.error === "string" ? data.error : "Save failed");
      }
      setSaved(true);
      setTimeout(onSaved, 600);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Save failed");
    } finally {
      setIsSaving(false);
    }
  }

  const textField = (
    label: string,
    name: string,
    value: string | null,
    onChange: (v: string | null) => void,
    type: string = "text"
  ) => (
    <Input
      label={label}
      name={name}
      type={type}
      value={value ?? ""}
      onChange={(e) => onChange(e.target.value)}
    />
  );

  const moneyField = (
    label: string,
    name: string,
    value: number | null,
    onChange: (v: number | null) => void
  ) => (
    <Input
      label={label}
      name={name}
      type="number"
      step="0.01"
      inputMode="decimal"
      value={value === null ? "" : String(value)}
      onChange={(e) => onChange(num(e.target.value))}
    />
  );

  return (
    <div className="max-w-3xl space-y-6">
      {error && (
        <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      )}

      <Card>
        <h3 className="mb-4 text-base font-semibold">Client & trip</h3>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Input label="Client name" name="clientName" value={clientName} onChange={(e) => setClientName(e.target.value)} />
          <Input label="Booked by" name="bookedBy" value={bookedBy} onChange={(e) => setBookedBy(e.target.value)} />
          <div className="sm:col-span-2">
            <Input
              label="Passengers"
              name="paxNames"
              value={paxNames}
              onChange={(e) => setPaxNames(e.target.value)}
              helperText="Everyone travelling, separated by commas."
            />
          </div>
          <Input label="Trip starts" name="tripStart" type="date" value={tripStart} onChange={(e) => setTripStart(e.target.value)} />
          <Input label="Trip ends" name="tripEnd" type="date" value={tripEnd} onChange={(e) => setTripEnd(e.target.value)} />
        </div>
      </Card>

      {items.map((r, i) => (
        <Card key={r._key}>
          <div className="mb-4 flex items-center justify-between gap-2">
            <h3 className="text-base font-semibold">
              Reservation {i + 1}
              {str(r.propertyName) || str(r.supplierName) ? (
                <span className="font-normal text-gray-500"> — {str(r.propertyName) ?? str(r.supplierName)}</span>
              ) : null}
            </h3>
            <div className="flex gap-1">
              <Button variant="ghost" size="sm" icon={ChevronUp} onClick={() => moveItem(r._key, -1)} disabled={i === 0} aria-label="Move up" />
              <Button variant="ghost" size="sm" icon={ChevronDown} onClick={() => moveItem(r._key, 1)} disabled={i === items.length - 1} aria-label="Move down" />
              <Button
                variant="ghost"
                size="sm"
                icon={Trash2}
                onClick={() => setItems((prev) => prev.filter((x) => x._key !== r._key))}
                aria-label="Remove reservation"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {textField("Supplier", `${r._key}-supplierName`, r.supplierName, (v) => patchItem(r._key, { supplierName: v }))}
            {textField("Confirmation number", `${r._key}-confirmationNumber`, r.confirmationNumber, (v) => patchItem(r._key, { confirmationNumber: v }))}
            {textField("Product type", `${r._key}-productType`, r.productType, (v) => patchItem(r._key, { productType: v }))}
            {textField("Property / ship", `${r._key}-propertyName`, r.propertyName, (v) => patchItem(r._key, { propertyName: v }))}
            {textField("Departure date", `${r._key}-departDate`, r.departDate, (v) => patchItem(r._key, { departDate: v }), "date")}
            {textField("Departure time", `${r._key}-departTime`, r.departTime, (v) => patchItem(r._key, { departTime: v }), "time")}
            {textField("Departure city", `${r._key}-departCity`, r.departCity, (v) => patchItem(r._key, { departCity: v }))}
            {textField("Return date", `${r._key}-returnDate`, r.returnDate, (v) => patchItem(r._key, { returnDate: v }), "date")}
            {textField("Return time", `${r._key}-returnTime`, r.returnTime, (v) => patchItem(r._key, { returnTime: v }), "time")}
            {textField("Return city", `${r._key}-returnCity`, r.returnCity, (v) => patchItem(r._key, { returnCity: v }))}
            <div className="sm:col-span-2">
              {textField("Room / service", `${r._key}-roomServiceText`, r.roomServiceText, (v) => patchItem(r._key, { roomServiceText: v }))}
            </div>
            <div className="sm:col-span-2">
              <label htmlFor={`${r._key}-flightDetails`} className="mb-1 block text-sm font-medium text-gray-700">Flight / travel details</label>
              <textarea
                id={`${r._key}-flightDetails`}
                className="form-control"
                rows={2}
                value={r.flightDetails ?? ""}
                onChange={(e) => patchItem(r._key, { flightDetails: e.target.value })}
              />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor={`${r._key}-remarks`} className="mb-1 block text-sm font-medium text-gray-700">Remarks</label>
              <textarea
                id={`${r._key}-remarks`}
                className="form-control"
                rows={2}
                value={r.remarks ?? ""}
                onChange={(e) => patchItem(r._key, { remarks: e.target.value })}
              />
            </div>
          </div>

          <div className="mt-5 rounded-xl border border-amber-200 bg-amber-50 p-4">
            <p className="mb-3 text-sm font-semibold text-amber-900">
              Pricing — agent only, never shown to clients
            </p>
            <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
              {moneyField("Published fare", `${r._key}-publishedFare`, r.publishedFare, (v) => patchItem(r._key, { publishedFare: v }))}
              {moneyField("Selling fare", `${r._key}-sellingFare`, r.sellingFare, (v) => patchItem(r._key, { sellingFare: v }))}
              {moneyField("Tax", `${r._key}-taxAmount`, r.taxAmount, (v) => patchItem(r._key, { taxAmount: v }))}
              {moneyField("Commission", `${r._key}-commission`, r.commission, (v) => patchItem(r._key, { commission: v }))}
            </div>
          </div>
        </Card>
      ))}

      <Button variant="secondary" icon={Plus} onClick={() => setItems((prev) => [...prev, newEditable()])}>
        Add a reservation
      </Button>

      <div className="flex gap-2">
        <Button onClick={handleSave} isLoading={isSaving} saved={saved}>
          Save
        </Button>
        <Button variant="ghost" onClick={onCancel} disabled={isSaving}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
