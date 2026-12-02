import React from "react";
import Link from "next/link";
import { ArrowRight, ClipboardList } from "lucide-react";
import { requireAuth } from "@/lib/auth";
import { listBookings } from "@/lib/bookings";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import NewBookingSheetButton from "@/components/admin/bookings/NewBookingSheetButton";

export const dynamic = "force-dynamic";

/**
 * Booking Sheets list (Step A). Agent-only working records for
 * ClientLinq invoicing. Desktop surface by design.
 */
export default async function BookingsPage() {
  await requireAuth();
  const rows = await listBookings();

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-semibold">Booking Sheets</h2>
          <p className="mt-1 text-sm text-gray-500">
            Copy-ready sheets for keying bookings into ClientLinq. Start one blank, or from an
            itinerary in the Itinerary Library.
          </p>
        </div>
        <NewBookingSheetButton />
      </div>

      {rows.length === 0 ? (
        <Card>
          <EmptyState
            icon={ClipboardList}
            title="No booking sheets yet. Create one here, or from any itinerary."
            action={<NewBookingSheetButton />}
          />
        </Card>
      ) : (
        <div className="space-y-2">
          {rows.map((r) => (
            <Card key={r.id}>
              <div className="flex items-center justify-between gap-4">
                <div className="min-w-0 flex-1">
                  <Link href={`/admin/bookings/${r.id}`} className="font-medium hover:underline">
                    {r.clientName?.trim() || "Untitled booking"}
                  </Link>
                  <p className="text-sm text-gray-500">
                    {[
                      [r.tripStart, r.tripEnd].filter(Boolean).join(" → ") || null,
                      r.itineraryTitle ? `from ${r.itineraryTitle}` : null,
                      `${r.reservationCount} reservation${r.reservationCount === 1 ? "" : "s"}`,
                      r.copiedCount > 0 ? `${r.copiedCount} fields copied` : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                </div>
                <Link href={`/admin/bookings/${r.id}`} className="inline-flex shrink-0 items-center gap-1 text-sm text-primary hover:underline">
                  Open sheet
                  <ArrowRight size={14} aria-hidden="true" />
                </Link>
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
