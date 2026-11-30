import React from "react";

export default function OfflinePage() {
  return (
    <div className="bg-surface border border-ui-border rounded-ui-lg p-6 text-center shadow-card mt-8">
      <h2 className="font-sans text-[17px] font-semibold leading-[22px] text-ui-text mb-2">You&apos;re offline</h2>
      <p className="font-sans text-sm text-ui-muted mb-4">
        Your portals and trips will be here when the connection is back.
      </p>
      <a
        href="/m/portals"
        className="inline-flex items-center px-4 min-h-11 rounded-ui bg-primary text-[var(--color-on-primary)] font-sans text-sm font-medium hover:opacity-90 transition duration-100 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
      >
        Try again
      </a>
    </div>
  );
}
