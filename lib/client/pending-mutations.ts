// Tracks in-flight /api/m mutations that change what a client sees
// on a portal wall (wall items, notices, portal details, theme).
//
// Portal preview reads straight from the DB, so navigating to it
// while a mutation is still in flight would render the pre-edit
// state (preview plan Slice 0.1). Preview links await
// whenMutationsSettled() before navigating. Module-level state
// survives SPA navigation, which is exactly the window that matters
// (tap a wall edit, immediately tap through to preview).

const pending = new Set<Promise<unknown>>();

export function trackMutation<T>(promise: Promise<T>): Promise<T> {
  pending.add(promise);
  const done = () => {
    pending.delete(promise);
  };
  void promise.then(done, done);
  return promise;
}

/** fetch() for mutations that affect the client-facing wall. */
export function mutationFetch(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<Response> {
  return trackMutation(fetch(input, init));
}

export async function whenMutationsSettled(): Promise<void> {
  while (pending.size > 0) {
    await Promise.allSettled([...pending]);
  }
}
