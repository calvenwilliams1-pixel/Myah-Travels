import React from "react";

export default function OfflinePage() {
  return (
    <div className="bg-white border border-gray-200 rounded-lg p-6 text-center shadow-sm mt-8">
      <h2 className="font-semibold text-lg mb-2">You&apos;re offline</h2>
      <p className="text-sm text-gray-600 mb-4">
        Your portals and trips will be here when the connection is back.
      </p>
      <a
        href="/m/portals"
        className="inline-block px-4 py-2 rounded-lg bg-primary text-white text-sm font-medium hover:opacity-90"
      >
        Try again
      </a>
    </div>
  );
}
