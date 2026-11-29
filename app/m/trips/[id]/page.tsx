import React from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getItineraryForMobile, MobileApiError } from "@/lib/mobile-api";
import DayScreen from "@/components/mobile/DayScreen";

export const dynamic = "force-dynamic";

export default async function MobileTripPage({
  params,
}: {
  params: { id: string };
}) {
  let payload;
  try {
    payload = await getItineraryForMobile(Number(params.id));
  } catch (err) {
    if (err instanceof MobileApiError && err.status === 404) notFound();
    throw err;
  }

  return (
    <div>
      <Link href="/m/trips" className="text-sm text-primary hover:underline">
        ← Trips
      </Link>
      <h1 className="text-xl font-semibold mt-2 mb-3">{payload.itinerary.title}</h1>
      <DayScreen initial={payload} />
    </div>
  );
}
