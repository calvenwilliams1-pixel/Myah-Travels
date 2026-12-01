"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { X } from "lucide-react";
import PhotoField from "@/components/shared/PhotoField";
import { IconButton } from "@/components/ui/IconButton";
import SuggestionList, { type SuggestionItem } from "@/components/mobile/SuggestionList";
import { filterAndRank } from "@/lib/client/suggestion-rank";
import { useToast } from "@/components/ui/toast/ToastProvider";

export interface StayCardData {
  id: number;
  sectionId: number;
  hotelName: string;
  kind: string;
  checkInDate: string;
  checkOutDate: string;
  checkInTime: string | null;
  checkOutTime: string | null;
  address: string | null;
  notes: string | null;
  mealPlan: string | null;
  cruiseLine: string | null;
  cabin: string | null;
  deck: string | null;
  embarkPort: string | null;
  disembarkPort: string | null;
  resortBrand: string | null;
  imagePath: string | null;
  imageAlt: string | null;
}

interface Catalogs {
  cruiseLines: { name: string; ships: string[] }[];
  resortBrands: string[];
  recentStays: string[];
}

const KINDS = [
  { value: "hotel", label: "Hotel" },
  { value: "resort", label: "Resort" },
  { value: "cruise", label: "Cruise" },
] as const;

const MEAL_PLANS = ["All-inclusive", "Breakfast included", "Half board", "Room only"];

export default function StaySheet({
  itineraryId,
  defaultCheckIn,
  stay,
  onClose,
  onSaved,
  onRemoved,
}: {
  itineraryId: number;
  defaultCheckIn: string;
  stay?: StayCardData;
  onClose: () => void;
  onSaved: () => void;
  onRemoved: (stay: StayCardData, tombstoneId: number | null) => void;
}) {
  const editing = !!stay;
  const [kind, setKind] = useState(stay?.kind ?? "hotel");
  const [name, setName] = useState(stay?.hotelName ?? "");
  const [checkIn, setCheckIn] = useState(stay?.checkInDate ?? defaultCheckIn);
  const [checkOut, setCheckOut] = useState(stay?.checkOutDate ?? "");
  const [mealPlan, setMealPlan] = useState(stay?.mealPlan ?? "");
  const [resortBrand, setResortBrand] = useState(stay?.resortBrand ?? "");
  const [cruiseLine, setCruiseLine] = useState(stay?.cruiseLine ?? "");
  const [cabin, setCabin] = useState(stay?.cabin ?? "");
  const [deck, setDeck] = useState(stay?.deck ?? "");
  const [embarkPort, setEmbarkPort] = useState(stay?.embarkPort ?? "");
  const [disembarkPort, setDisembarkPort] = useState(stay?.disembarkPort ?? "");
  const [address, setAddress] = useState(stay?.address ?? "");
  const [notes, setNotes] = useState(stay?.notes ?? "");
  const [imagePath, setImagePath] = useState<string | null>(stay?.imagePath ?? null);
  const [imageAlt, setImageAlt] = useState<string | null>(stay?.imageAlt ?? null);
  const [showMore, setShowMore] = useState(
    !!(stay?.address || stay?.notes || stay?.cabin || stay?.embarkPort)
  );
  const [catalogs, setCatalogs] = useState<Catalogs | null>(null);
  const [suggItems, setSuggItems] = useState<SuggestionItem[]>([]);
  const [picked, setPicked] = useState<{ id: string; label: string } | null>(null);
  const { showToast } = useToast();
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const keyRef = useRef(crypto.randomUUID());

  useEffect(() => {
    fetch("/api/m/catalogs", { headers: { Accept: "application/json" } })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d && setCatalogs(d as Catalogs))
      .catch(() => {});
  }, []);

  // Suggestion memory, prefetched once at open; filtered + ranked
  // on-device as she types.
  useEffect(() => {
    let cancelled = false;
    fetch("/api/m/suggestions?field=stay_name", {
      headers: { Accept: "application/json" },
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!cancelled && d && Array.isArray(d.items)) {
          setSuggItems(d.items as SuggestionItem[]);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const nameSuggestions = useMemo(
    () => (kind === "cruise" ? [] : filterAndRank(suggItems, name)),
    [suggItems, name, kind]
  );

  function pickSuggestion(item: SuggestionItem) {
    setName(item.label);
    setPicked({ id: item.id, label: item.label });
    // Address fills only on tap, and only into an empty field —
    // a wrong address must never silently overwrite hers.
    if (item.fill?.address && address.trim() === "") {
      const prev = address;
      setAddress(item.fill.address);
      setShowMore(true);
      showToast("Address filled", {
        variant: "success",
        duration: 8000,
        actions: [{ label: "Undo", onClick: () => setAddress(prev) }],
      });
    }
  }

  const shipMatches = useMemo(() => {
    if (!catalogs || kind !== "cruise" || name.trim().length < 2) return [];
    const q = name.toLowerCase();
    const out: { ship: string; line: string }[] = [];
    for (const line of catalogs.cruiseLines) {
      for (const ship of line.ships) {
        if (ship.toLowerCase().includes(q)) out.push({ ship, line: line.name });
        if (out.length >= 6) return out;
      }
    }
    return out;
  }, [catalogs, kind, name]);

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const body: Record<string, unknown> = {
        kind,
        hotelName: name.trim(),
        checkInDate: checkIn,
        checkOutDate: checkOut,
        mealPlan: mealPlan || null,
        resortBrand: kind === "resort" ? resortBrand || null : null,
        cruiseLine: kind === "cruise" ? cruiseLine || null : null,
        cabin: kind === "cruise" ? cabin.trim() || null : null,
        deck: kind === "cruise" ? deck.trim() || null : null,
        embarkPort: kind === "cruise" ? embarkPort.trim() || null : null,
        disembarkPort: kind === "cruise" ? disembarkPort.trim() || null : null,
        address: address.trim() || null,
        notes: notes.trim() || null,
        imagePath,
        imageAlt,
        ...(kind !== "cruise" && name.trim()
          ? {
              sugg: [
                {
                  field: "stay.hotel_name",
                  event:
                    picked && name.trim() === picked.label
                      ? "accepted"
                      : "typed_fresh",
                  value: name.trim(),
                },
              ],
            }
          : {}),
      };
      const res = await fetch(
        editing
          ? `/api/m/itineraries/${itineraryId}/stays/${stay.id}`
          : `/api/m/itineraries/${itineraryId}/stays`,
        {
          method: editing ? "PATCH" : "POST",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": keyRef.current,
          },
          body: JSON.stringify(body),
        }
      );
      const data = await res.json().catch(() => null);
      if (res.ok) {
        onSaved();
        onClose();
        return;
      }
      setError(data?.error?.message ?? "Couldn't save. Try again.");
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!stay) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/m/itineraries/${itineraryId}/stays/${stay.id}`, {
        method: "DELETE",
        headers: { "Idempotency-Key": crypto.randomUUID() },
      });
      const data = await res.json().catch(() => null);
      if (res.ok) {
        onRemoved(stay, data?.tombstoneId ?? null);
        onClose();
        return;
      }
      setError(data?.error?.message ?? "Couldn't remove it. Try again.");
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  const canSave = !saving && name.trim() !== "" && checkIn !== "" && checkOut !== "";

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40" role="dialog" aria-modal="true">
      <div className="w-full max-w-2xl max-h-[92vh] overflow-y-auto rounded-t-2xl bg-surface p-4 pb-6 shadow-sheet">
        <div className="flex justify-center -mt-1 mb-1" aria-hidden="true">
          <span className="h-1 w-9 rounded-full bg-ui-border-strong" />
        </div>
        <div className="flex items-center justify-between mb-3">
          <h2 className="font-sans text-[15px] font-semibold leading-5 text-ui-text">{editing ? "Edit stay" : "Add a stay"}</h2>
          <IconButton icon={X} label="Cancel" onClick={onClose} className="-mr-2" />
        </div>

        <div className="grid grid-cols-3 gap-2 mb-3">
          {KINDS.map((k) => (
            <button
              key={k.value}
              type="button"
              onClick={() => setKind(k.value)}
              className={`rounded-ui border px-2 py-2.5 font-sans text-sm font-medium min-h-11 transition duration-100 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                kind === k.value
                  ? "bg-primary text-[var(--color-on-primary)] border-primary"
                  : "bg-surface text-ui-text border-ui-border-strong"
              }`}
            >
              {k.label}
            </button>
          ))}
        </div>

        <label className="block font-sans text-sm font-medium text-ui-text mb-1">
          {kind === "cruise" ? "Ship" : kind === "resort" ? "Resort" : "Hotel"}
        </label>
        <input
          type="text"
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            // Typing over a picked suggestion breaks the link.
            if (picked && e.target.value !== picked.label) setPicked(null);
          }}
          placeholder={kind === "cruise" ? "Start typing the ship name" : "e.g. Hotel Riu Palace"}
          className="w-full rounded-ui border border-ui-border-strong px-3 py-2.5 font-sans text-base text-ui-text bg-surface focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary mb-2"
          maxLength={160}
        />

        {kind !== "cruise" && (
          <SuggestionList items={nameSuggestions} onPick={pickSuggestion} />
        )}

        {kind === "cruise" && shipMatches.length > 0 && (
          <div className="flex flex-wrap gap-2 mb-3">
            {shipMatches.map((m) => (
              <button
                key={`${m.line}-${m.ship}`}
                type="button"
                onClick={() => {
                  setName(m.ship);
                  setCruiseLine(m.line);
                }}
                className="rounded-full border border-ui-border-strong bg-canvas px-3.5 min-h-11 inline-flex items-center font-sans text-sm text-ui-text transition duration-100 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                {m.ship} · {m.line}
              </button>
            ))}
          </div>
        )}
        {kind === "cruise" && cruiseLine && (
          <p className="text-xs text-ui-muted mb-3">{cruiseLine}</p>
        )}

        {kind !== "cruise" && catalogs && catalogs.recentStays.length > 0 && !editing && name.trim() === "" && (
          <div className="flex flex-wrap gap-2 mb-3">
            {catalogs.recentStays.map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setName(r)}
                className="rounded-full border border-ui-border-strong bg-canvas px-3.5 min-h-11 inline-flex items-center font-sans text-sm text-ui-text transition duration-100 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                {r}
              </button>
            ))}
          </div>
        )}

        {kind === "resort" && catalogs && (
          <>
            <label className="block font-sans text-sm font-medium text-ui-text mb-1">Brand</label>
            <select
              value={resortBrand}
              onChange={(e) => setResortBrand(e.target.value)}
              className="w-full rounded-ui border border-ui-border-strong px-3 py-2.5 font-sans text-base text-ui-text bg-surface focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary mb-3"
            >
              <option value="">Pick a brand (optional)</option>
              {catalogs.resortBrands.map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </select>
            <label className="block font-sans text-sm font-medium text-ui-text mb-1">Meals</label>
            <div className="flex flex-wrap gap-2 mb-3">
              {MEAL_PLANS.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setMealPlan(mealPlan === p ? "" : p)}
                  className={`rounded-full border px-3.5 min-h-11 inline-flex items-center font-sans text-sm transition duration-100 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                    mealPlan === p
                      ? "bg-primary text-[var(--color-on-primary)] border-primary"
                      : "border-ui-border-strong bg-canvas text-ui-text"
                  }`}
                >
                  {p}
                </button>
              ))}
            </div>
          </>
        )}

        <div className="grid grid-cols-2 gap-3 mb-3">
          <div>
            <label className="block font-sans text-sm font-medium text-ui-text mb-1">
              {kind === "cruise" ? "Sails" : "Check-in"}
            </label>
            <input
              type="date"
              value={checkIn}
              onChange={(e) => setCheckIn(e.target.value)}
              className="w-full rounded-ui border border-ui-border-strong px-3 py-2.5 font-sans text-base text-ui-text bg-surface focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary"
            />
          </div>
          <div>
            <label className="block font-sans text-sm font-medium text-ui-text mb-1">
              {kind === "cruise" ? "Returns" : "Check-out"}
            </label>
            <input
              type="date"
              value={checkOut}
              min={checkIn || undefined}
              onChange={(e) => setCheckOut(e.target.value)}
              className="w-full rounded-ui border border-ui-border-strong px-3 py-2.5 font-sans text-base text-ui-text bg-surface focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary"
            />
          </div>
        </div>

        <button
          type="button"
          onClick={() => setShowMore((v) => !v)}
          className="font-sans text-sm font-medium text-[var(--color-primary-text)] mb-3 min-h-[44px] inline-flex items-center rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          {showMore ? "− Fewer details" : "+ More details"}
        </button>

        <div className="mb-3">
          <PhotoField
            value={imagePath}
            onChange={(p, alt) => {
              setImagePath(p);
              if (alt && !imageAlt) setImageAlt(alt);
            }}
            uploadUrl="/api/m/itinerary-photos"
            uploadHeaders={{ "Idempotency-Key": crypto.randomUUID() }}
            uploadKind="stay"
            uploadLabel={name}
            libraryUrl="/api/m/media"
            propertyName={name}
            pickerVariant="mobile"
          />
        </div>

        {showMore && (
          <div>
            {kind === "cruise" && (
              <>
                <div className="grid grid-cols-2 gap-3 mb-3">
                  <div>
                    <label className="block font-sans text-sm font-medium text-ui-text mb-1">Cabin</label>
                    <input
                      type="text"
                      value={cabin}
                      onChange={(e) => setCabin(e.target.value)}
                      className="w-full rounded-ui border border-ui-border-strong px-3 py-2.5 font-sans text-base text-ui-text bg-surface focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary"
                      maxLength={80}
                    />
                  </div>
                  <div>
                    <label className="block font-sans text-sm font-medium text-ui-text mb-1">Deck</label>
                    <input
                      type="text"
                      value={deck}
                      onChange={(e) => setDeck(e.target.value)}
                      className="w-full rounded-ui border border-ui-border-strong px-3 py-2.5 font-sans text-base text-ui-text bg-surface focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary"
                      maxLength={80}
                    />
                  </div>
                </div>
                <label className="block font-sans text-sm font-medium text-ui-text mb-1">Leaves from</label>
                <input
                  type="text"
                  value={embarkPort}
                  onChange={(e) => setEmbarkPort(e.target.value)}
                  className="w-full rounded-ui border border-ui-border-strong px-3 py-2.5 font-sans text-base text-ui-text bg-surface focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary mb-3"
                  maxLength={120}
                />
                <label className="block font-sans text-sm font-medium text-ui-text mb-1">Returns to</label>
                <input
                  type="text"
                  value={disembarkPort}
                  onChange={(e) => setDisembarkPort(e.target.value)}
                  className="w-full rounded-ui border border-ui-border-strong px-3 py-2.5 font-sans text-base text-ui-text bg-surface focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary mb-3"
                  maxLength={120}
                />
              </>
            )}
            {kind !== "cruise" && (
              <>
                <label className="block font-sans text-sm font-medium text-ui-text mb-1">Address</label>
                <input
                  type="text"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  className="w-full rounded-ui border border-ui-border-strong px-3 py-2.5 font-sans text-base text-ui-text bg-surface focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary mb-3"
                  maxLength={300}
                />
              </>
            )}
            <label className="block font-sans text-sm font-medium text-ui-text mb-1">Note</label>
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full rounded-ui border border-ui-border-strong px-3 py-2.5 font-sans text-base text-ui-text bg-surface focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary mb-3"
              rows={3}
              maxLength={2000}
            />
          </div>
        )}

        {error && (
          <p className="rounded-ui bg-danger/10 border border-danger/20 text-red-800 text-sm px-3 py-2 mb-3">
            Not saved yet. {error}
          </p>
        )}

        <button
          type="button"
          disabled={!canSave}
          onClick={save}
          className="w-full rounded-ui bg-primary text-[var(--color-on-primary)] font-medium py-3 disabled:opacity-50 font-sans min-h-11 transition duration-100 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
        >
          {saving ? "Saving…" : "Save"}
        </button>
        {editing && (
          <button
            type="button"
            disabled={busy}
            onClick={remove}
            className="w-full rounded-ui border border-danger/30 bg-surface text-danger font-medium py-3 mt-2 disabled:opacity-50 font-sans min-h-11 transition duration-100 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
          >
            Remove this stay
          </button>
        )}
      </div>
    </div>
  );
}
