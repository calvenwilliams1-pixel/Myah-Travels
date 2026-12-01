import { getWording } from "@/lib/wording";

/**
 * "This trip has ended" — the end-state for an installed portal
 * whose trip is over (offline PWA build, 2026-12-01). Static, no
 * session required: by the time a client lands here their session
 * is gone, and the service worker sends them here when the cached
 * trip's purge date passes.
 */
export default async function PortalEndedPage() {
  const wording = await getWording();
  return (
    <div className="min-h-screen flex items-center justify-center px-4">
      <div className="text-center max-w-md">
        <h1 className="text-2xl font-semibold mb-4">{wording.trip_ended_heading}</h1>
        <p className="text-gray-600">{wording.trip_ended_body}</p>
        <p className="text-sm text-gray-500 mt-4">{wording.trip_ended_remove_hint}</p>
        <p className="mt-6">
          <a href="/" className="text-primary font-medium hover:underline">
            Back to MyCalTravels
          </a>
        </p>
      </div>
    </div>
  );
}
