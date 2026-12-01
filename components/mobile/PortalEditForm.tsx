"use client";

import React, { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { INPUT_CLASSES } from "@/components/ui/Field";
import PhotoField from "@/components/shared/PhotoField";
import { HERO_PRESETS } from "@/lib/portal/hero-presets";
import type { MobilePortalDetail } from "@/lib/mobile-api/portals";
import { mutationFetch } from "@/lib/client/pending-mutations";

/**
 * Trip Details & Cover (phone). Name, dates, the keep-until date
 * and the hero. The purge date shows in plain words so moving a
 * date earlier never surprises; clearing keep-until goes back to
 * the default (return date + 90 days).
 */

const PRESET_SWATCH: Record<string, { className?: string; style?: React.CSSProperties; label: string }> = {
  brand: { style: { background: "linear-gradient(120deg, #4a7c59 0%, #33573f 100%)" }, label: "Brand" },
  minimal: { className: "bg-surface", label: "Minimal" },
  coastal: { className: "bg-gradient-to-r from-blue-700 to-cyan-700", label: "Coastal" },
  dark: { className: "bg-ui-text", label: "Dark" },
  desert: { className: "bg-gradient-to-r from-amber-300 to-orange-400", label: "Desert" },
  alpine: { className: "bg-gradient-to-r from-emerald-700 to-teal-700", label: "Alpine" },
  tropical: { className: "bg-gradient-to-r from-teal-700 to-rose-600", label: "Tropical" },
  editorial: { className: "bg-slate-800", label: "Editorial" },
  sunset: { className: "bg-gradient-to-r from-rose-600 to-orange-600", label: "Sunset" },
};

function addDays(isoDate: string, days: number): string {
  const d = new Date(isoDate + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function fmtDate(iso: string | null): string {
  if (!iso) return "";
  return new Date(iso + "T00:00:00Z").toLocaleDateString("en-CA", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** PhotoField works with stored relative paths. */
function toPhotoValue(heroImage: string | null): string | null {
  if (!heroImage) return null;
  if (heroImage.startsWith("/api/uploads/")) return heroImage.slice("/api/uploads/".length);
  return heroImage;
}

export default function PortalEditForm({ portal }: { portal: MobilePortalDetail }) {
  const router = useRouter();
  const [name, setName] = useState(portal.name);
  const [departureDate, setDepartureDate] = useState(portal.departureDate ?? "");
  const [returnDate, setReturnDate] = useState(portal.returnDate ?? "");
  const [heroTitle, setHeroTitle] = useState(portal.heroTitle ?? "");
  const [heroSubtitle, setHeroSubtitle] = useState(portal.heroSubtitle ?? "");
  const [heroImage, setHeroImage] = useState<string | null>(toPhotoValue(portal.heroImage));
  const [heroPreset, setHeroPreset] = useState(portal.heroPreset);
  const [keepUntil, setKeepUntil] = useState(portal.keepUntil ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmEarlier, setConfirmEarlier] = useState(false);
  const keyRef = useRef(crypto.randomUUID());

  // The keep-until date wins over return+90; blank = the default.
  const displayPurge = keepUntil
    ? keepUntil
    : returnDate
      ? addDays(returnDate, 90)
      : portal.purgeDate;

  const movedEarlier =
    (returnDate !== "" &&
      portal.returnDate !== null &&
      returnDate < portal.returnDate &&
      !keepUntil) ||
    (keepUntil !== "" &&
      portal.purgeDate !== null &&
      keepUntil < portal.purgeDate);

  function buildPatch(): Record<string, unknown> {
    const patch: Record<string, unknown> = {};
    if (name.trim() !== portal.name) patch.name = name.trim();
    if ((departureDate || null) !== portal.departureDate) {
      patch.departureDate = departureDate || null;
    }
    if ((returnDate || null) !== portal.returnDate) {
      patch.returnDate = returnDate || null;
    }
    if ((heroTitle.trim() || null) !== portal.heroTitle) {
      patch.heroTitle = heroTitle.trim() || null;
    }
    if ((heroSubtitle.trim() || null) !== portal.heroSubtitle) {
      patch.heroSubtitle = heroSubtitle.trim() || null;
    }
    if (heroImage !== toPhotoValue(portal.heroImage)) {
      patch.heroImage = heroImage;
    }
    if (heroPreset !== portal.heroPreset) patch.heroPreset = heroPreset;
    if ((keepUntil || null) !== portal.keepUntil) {
      patch.keepUntil = keepUntil || null;
    }
    return patch;
  }

  async function save() {
    const patch = buildPatch();
    if (Object.keys(patch).length === 0) {
      router.push(`/m/portals/${portal.id}`);
      return;
    }
    if (movedEarlier && !confirmEarlier) {
      setConfirmEarlier(true);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const res = await mutationFetch(`/api/m/portals/${portal.id}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": keyRef.current,
        },
        body: JSON.stringify(patch),
      });
      const data = await res.json().catch(() => null);
      if (res.ok) {
        router.push(`/m/portals/${portal.id}`);
        router.refresh();
        return;
      }
      setError(data?.error?.message ?? "Couldn't save. Try again.");
      keyRef.current = crypto.randomUUID();
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      <label className="block font-sans text-ui-secondary font-medium text-ui-text mb-1">Trip name</label>
      <input
        type="text"
        value={name}
        onChange={(e) => setName(e.target.value)}
        className={`${INPUT_CLASSES} mb-3`}
        maxLength={120}
      />

      <div className="grid grid-cols-2 gap-3 mb-1">
        <div>
          <label className="block font-sans text-ui-secondary font-medium text-ui-text mb-1">Leaves</label>
          <input
            type="date"
            value={departureDate}
            onChange={(e) => setDepartureDate(e.target.value)}
            className={INPUT_CLASSES}
          />
        </div>
        <div>
          <label className="block font-sans text-ui-secondary font-medium text-ui-text mb-1">Returns</label>
          <input
            type="date"
            value={returnDate}
            min={departureDate || undefined}
            onChange={(e) => {
              setReturnDate(e.target.value);
              setConfirmEarlier(false);
            }}
            className={INPUT_CLASSES}
          />
        </div>
      </div>
      {!portal.isPromo && (
        <div className="mb-4">
          <label className="block font-sans text-ui-secondary font-medium text-ui-text mb-1">
            Keep client access until
          </label>
          <input
            type="date"
            value={keepUntil}
            onChange={(e) => {
              setKeepUntil(e.target.value);
              setConfirmEarlier(false);
            }}
            className={INPUT_CLASSES}
          />
          <p className="text-ui-caption text-ui-muted mt-1">
            {keepUntil
              ? `Client access ends ${fmtDate(keepUntil)}. Clear the date to use the default instead.`
              : displayPurge
                ? `Default: 90 days after the return date — access ends ${fmtDate(displayPurge)}. Pick a date to change it.`
                : "No end date yet — add a return date and client access will end 90 days after the trip."}
          </p>
          {keepUntil && (
            <button
              type="button"
              onClick={() => setKeepUntil("")}
              className="font-sans text-ui-secondary font-medium text-[var(--color-primary-text)] min-h-11 inline-flex items-center rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              Use the default instead
            </button>
          )}
        </div>
      )}
      {portal.isPromo && (
        <p className="text-ui-caption text-ui-muted mb-4">
          This portal never expires.
        </p>
      )}

      <label className="block font-sans text-ui-secondary font-medium text-ui-text mb-1">
        Cover title
      </label>
      <input
        type="text"
        value={heroTitle}
        onChange={(e) => setHeroTitle(e.target.value)}
        placeholder={name || "Trip name"}
        className={`${INPUT_CLASSES} mb-3`}
        maxLength={200}
      />

      <label className="block font-sans text-ui-secondary font-medium text-ui-text mb-1">
        Cover subtitle
      </label>
      <input
        type="text"
        value={heroSubtitle}
        onChange={(e) => setHeroSubtitle(e.target.value)}
        placeholder="e.g. June 15–22, 2026"
        className={`${INPUT_CLASSES} mb-4`}
        maxLength={300}
      />

      <div className="mb-4">
        <PhotoField
          value={heroImage}
          onChange={(path) => setHeroImage(path)}
          uploadUrl="/api/m/itinerary-photos"
          uploadHeaders={{ "Idempotency-Key": crypto.randomUUID() }}
          uploadKind="cover"
          libraryUrl="/api/m/media"
          pickerVariant="mobile"
          label="Cover photo"
        />
      </div>

      <label className="block font-sans text-ui-secondary font-medium text-ui-text mb-2">
        Cover style (used when there&apos;s no photo)
      </label>
      <div className="flex flex-wrap gap-2 mb-6">
        {HERO_PRESETS.map((preset) => {
          const sw = PRESET_SWATCH[preset];
          const selected = heroPreset === preset;
          return (
            <button
              key={preset}
              type="button"
              onClick={() => setHeroPreset(preset)}
              className={`flex items-center gap-2 rounded-full border px-4 min-h-11 font-sans text-ui-secondary font-medium bg-surface transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                selected
                  ? "border-primary ring-2 ring-primary/30 text-ui-text"
                  : "border-ui-border-strong text-ui-text"
              }`}
              aria-pressed={selected}
            >
              <span
                className={`inline-block w-5 h-5 rounded-full border border-ui-border-strong ${sw.className ?? ""}`}
                style={sw.style}
                aria-hidden="true"
              />
              {sw.label}
            </button>
          );
        })}
      </div>

      {confirmEarlier && (
        <div className="rounded-ui bg-ui-warning-bg border border-ui-warning/30 px-3 py-2 mb-3">
          <p className="text-ui-secondary text-ui-warning mb-2">
            This ends client access sooner — {fmtDate(displayPurge)}. Save anyway?
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={saving}
              onClick={save}
              className="rounded-ui bg-primary text-[var(--color-on-primary)] text-ui-secondary font-medium px-3 py-2 disabled:opacity-50 font-sans min-h-11 transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
            >
              Save anyway
            </button>
            <button
              type="button"
              onClick={() => setConfirmEarlier(false)}
              className="rounded-ui border border-ui-border-strong bg-surface text-ui-secondary font-medium px-3 py-2 text-ui-text font-sans min-h-11 transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
            >
              Keep editing
            </button>
          </div>
        </div>
      )}

      {error && (
        <p className="rounded-ui bg-ui-danger-bg border border-ui-danger/20 text-ui-danger text-ui-secondary px-3 py-2 mb-3">
          {error}
        </p>
      )}

      <button
        type="button"
        disabled={saving || name.trim() === ""}
        onClick={save}
        className="w-full rounded-ui bg-primary text-[var(--color-on-primary)] font-medium py-3 disabled:opacity-50 font-sans min-h-11 transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
      >
        {saving ? "Saving…" : "Save"}
      </button>
    </div>
  );
}
