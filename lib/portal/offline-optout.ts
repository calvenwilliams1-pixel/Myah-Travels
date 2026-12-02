/**
 * Page-side mirror of the portal service worker's per-portal
 * "removed from this device" tombstone (bug-hunt pwa R11).
 *
 * The worker's tombstone (in its registry cache) is authoritative
 * for caching, but the page needs the same fact in two gaps the
 * worker can't cover: (1) the member taps Remove while no worker
 * controls the page yet — the choice is recorded here and synced
 * to the worker on the next status exchange; (2) the page must not
 * ask for a precache or fire the offline-ready beacon for a portal
 * the member removed, even before the worker's status reply lands.
 *
 * Both copies are per-portal (keyed by slug), device-local, and
 * cleared only by the member's explicit re-enable. Sign-out/in
 * does not touch them.
 */

export function offlineRemovedStorageKey(slug: string): string {
  return `mct-offline-removed-${slug}`;
}

export function readOfflineRemoved(slug: string): boolean {
  try {
    return localStorage.getItem(offlineRemovedStorageKey(slug)) != null;
  } catch {
    return false;
  }
}

export function writeOfflineRemoved(slug: string, removed: boolean): void {
  try {
    if (removed) {
      localStorage.setItem(offlineRemovedStorageKey(slug), "1");
    } else {
      localStorage.removeItem(offlineRemovedStorageKey(slug));
    }
  } catch {
    // Private mode etc.: the worker tombstone still governs caching.
  }
}
