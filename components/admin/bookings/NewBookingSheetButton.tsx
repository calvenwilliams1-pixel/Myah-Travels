"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { ClipboardList, Plus } from "lucide-react";
import { Button } from "@/components/ui/Button";

/**
 * Creates a booking sheet — blank, or prefilled from an itinerary —
 * and opens it. Used on the Booking Sheets list (blank) and on each
 * row of the Itinerary Library (from that itinerary).
 */

interface NewBookingSheetButtonProps {
  fromItineraryId?: number;
  label?: string;
  size?: "sm" | "md";
  variant?: "primary" | "secondary" | "ghost";
}

export default function NewBookingSheetButton({
  fromItineraryId,
  label,
  size = "md",
  variant,
}: NewBookingSheetButtonProps) {
  const router = useRouter();
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleClick() {
    setIsSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/bookings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(fromItineraryId ? { fromItineraryId } : {}),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.id) {
        throw new Error(typeof data.error === "string" ? data.error : "Couldn't create the sheet");
      }
      router.push(`/admin/bookings/${data.id}`);
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't create the sheet");
      setIsSaving(false);
    }
  }

  return (
    <span className="inline-flex flex-col items-start gap-1">
      <Button
        variant={variant ?? (fromItineraryId ? "ghost" : "primary")}
        size={size}
        icon={fromItineraryId ? ClipboardList : Plus}
        onClick={handleClick}
        isLoading={isSaving}
      >
        {label ?? (fromItineraryId ? "Booking sheet" : "New booking sheet")}
      </Button>
      {error && <span className="text-sm text-red-600">{error}</span>}
    </span>
  );
}
