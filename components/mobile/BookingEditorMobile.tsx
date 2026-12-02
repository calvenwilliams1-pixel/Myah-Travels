"use client";

import React, { useState } from "react";
import { ChevronDown, ChevronUp, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Field, INPUT_CLASSES, TEXTAREA_CLASSES } from "@/components/ui/Field";
import { emptyReservation, type ReservationDraft } from "@/lib/bookings/prefill";
import type { BookingRow, ReservationRow } from "@/lib/bookings";

/**
 * Edit form for a booking sheet on the phone (parity fix slice E)
 * — the same fields as the computer's editor, one column.
 * Everything optional: Myah fills what the supplier confirmation
 * gives her and leaves the rest. Pricing lives in its own
 * clearly-labelled agent-only block and never appears anywhere a
 * client can see. Nothing saves until she taps Save, so Cancel
 * always brings the old sheet back untouched.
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

interface BookingEditorMobileProps {
  booking: BookingRow;
  reservations: ReservationRow[];
  onSaved: () => void;
  onCancel: () => void;
}

export default function BookingEditorMobile({
  booking,
  reservations,
  onSaved,
  onCancel,
}: BookingEditorMobileProps) {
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
      const res = await fetch(`/api/m/bookings/${booking.id}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": crypto.randomUUID(),
        },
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
        const msg =
          typeof data?.error?.message === "string" ? data.error.message : "Save failed";
        throw new Error(msg);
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
    <Field label={label} htmlFor={name}>
      <input
        id={name}
        name={name}
        type={type}
        className={INPUT_CLASSES}
        value={value ?? ""}
        onChange={(e) => onChange(e.target.value)}
      />
    </Field>
  );

  const moneyField = (
    label: string,
    name: string,
    value: number | null,
    onChange: (v: number | null) => void
  ) => (
    <Field label={label} htmlFor={name}>
      <input
        id={name}
        name={name}
        type="number"
        step="0.01"
        inputMode="decimal"
        className={INPUT_CLASSES}
        value={value === null ? "" : String(value)}
        onChange={(e) => onChange(num(e.target.value))}
      />
    </Field>
  );

  return (
    <div className="space-y-6">
      {error && (
        <p className="rounded-ui border border-ui-danger/30 bg-surface px-3 py-2 font-sans text-ui-secondary text-ui-danger">
          {error}
        </p>
      )}

      <section className="rounded-ui-lg border border-ui-border bg-surface p-4 shadow-card">
        <h2 className="mb-4 font-sans text-ui-row font-semibold text-ui-text">Client & trip</h2>
        <div className="space-y-4">
          <Field label="Client name" htmlFor="clientName">
            <input
              id="clientName"
              name="clientName"
              className={INPUT_CLASSES}
              value={clientName}
              onChange={(e) => setClientName(e.target.value)}
            />
          </Field>
          <Field label="Booked by" htmlFor="bookedBy">
            <input
              id="bookedBy"
              name="bookedBy"
              className={INPUT_CLASSES}
              value={bookedBy}
              onChange={(e) => setBookedBy(e.target.value)}
            />
          </Field>
          <Field
            label="Passengers"
            htmlFor="paxNames"
            helperText="Everyone travelling, separated by commas."
          >
            <input
              id="paxNames"
              name="paxNames"
              className={INPUT_CLASSES}
              value={paxNames}
              onChange={(e) => setPaxNames(e.target.value)}
            />
          </Field>
          <Field label="Trip starts" htmlFor="tripStart">
            <input
              id="tripStart"
              name="tripStart"
              type="date"
              className={INPUT_CLASSES}
              value={tripStart}
              onChange={(e) => setTripStart(e.target.value)}
            />
          </Field>
          <Field label="Trip ends" htmlFor="tripEnd">
            <input
              id="tripEnd"
              name="tripEnd"
              type="date"
              className={INPUT_CLASSES}
              value={tripEnd}
              onChange={(e) => setTripEnd(e.target.value)}
            />
          </Field>
        </div>
      </section>

      {items.map((r, i) => (
        <section
          key={r._key}
          className="rounded-ui-lg border border-ui-border bg-surface p-4 shadow-card"
        >
          <div className="mb-4 flex items-center justify-between gap-2">
            <h2 className="font-sans text-ui-row font-semibold text-ui-text">
              Reservation {i + 1}
              {str(r.propertyName) || str(r.supplierName) ? (
                <span className="font-normal text-ui-muted"> — {str(r.propertyName) ?? str(r.supplierName)}</span>
              ) : null}
            </h2>
            <div className="flex gap-1">
              <Button
                variant="subtle"
                size="touch"
                icon={ChevronUp}
                onClick={() => moveItem(r._key, -1)}
                disabled={i === 0}
                aria-label="Move up"
              />
              <Button
                variant="subtle"
                size="touch"
                icon={ChevronDown}
                onClick={() => moveItem(r._key, 1)}
                disabled={i === items.length - 1}
                aria-label="Move down"
              />
              <Button
                variant="subtle"
                size="touch"
                icon={Trash2}
                onClick={() => setItems((prev) => prev.filter((x) => x._key !== r._key))}
                aria-label="Remove reservation"
              />
            </div>
          </div>

          <div className="space-y-4">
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
            {textField("Room / service", `${r._key}-roomServiceText`, r.roomServiceText, (v) => patchItem(r._key, { roomServiceText: v }))}
            <Field label="Flight / travel details" htmlFor={`${r._key}-flightDetails`}>
              <textarea
                id={`${r._key}-flightDetails`}
                className={TEXTAREA_CLASSES}
                rows={2}
                value={r.flightDetails ?? ""}
                onChange={(e) => patchItem(r._key, { flightDetails: e.target.value })}
              />
            </Field>
            <Field label="Remarks" htmlFor={`${r._key}-remarks`}>
              <textarea
                id={`${r._key}-remarks`}
                className={TEXTAREA_CLASSES}
                rows={2}
                value={r.remarks ?? ""}
                onChange={(e) => patchItem(r._key, { remarks: e.target.value })}
              />
            </Field>
          </div>

          <div className="mt-6 rounded-ui-lg border border-amber-200 bg-amber-50 p-4">
            <p className="mb-3 font-sans text-ui-secondary font-semibold text-amber-900">
              Pricing — agent only, never shown to clients
            </p>
            <div className="grid grid-cols-2 gap-4">
              {moneyField("Published fare", `${r._key}-publishedFare`, r.publishedFare, (v) => patchItem(r._key, { publishedFare: v }))}
              {moneyField("Selling fare", `${r._key}-sellingFare`, r.sellingFare, (v) => patchItem(r._key, { sellingFare: v }))}
              {moneyField("Tax", `${r._key}-taxAmount`, r.taxAmount, (v) => patchItem(r._key, { taxAmount: v }))}
              {moneyField("Commission", `${r._key}-commission`, r.commission, (v) => patchItem(r._key, { commission: v }))}
            </div>
          </div>
        </section>
      ))}

      <Button
        variant="subtle"
        size="touch"
        icon={Plus}
        onClick={() => setItems((prev) => [...prev, newEditable()])}
      >
        Add a reservation
      </Button>

      <div className="flex gap-2">
        <Button size="touch" onClick={handleSave} isLoading={isSaving} saved={saved}>
          Save
        </Button>
        <Button variant="subtle" size="touch" onClick={onCancel} disabled={isSaving}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
