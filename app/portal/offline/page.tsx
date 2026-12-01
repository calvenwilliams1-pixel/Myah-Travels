/**
 * Portal offline fallback (offline PWA build, 2026-12-01) — the
 * page the portal service worker serves when a navigation has no
 * network and no cached copy. Static, no session required. Mirrors
 * the /m offline page's tone in portal styling.
 */
export default function PortalOfflinePage() {
  return (
    <div className="min-h-screen flex items-center justify-center px-4">
      <div className="text-center max-w-md">
        <h1 className="text-2xl font-semibold mb-4">You&apos;re offline</h1>
        <p className="text-gray-600">
          You&apos;re offline — your saved trip will be here when the connection is back.
        </p>
        <p className="mt-6">
          <a href="/" className="text-primary font-medium hover:underline">
            Try again
          </a>
        </p>
      </div>
    </div>
  );
}
