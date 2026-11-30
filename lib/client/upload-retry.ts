/**
 * Upload fetch with resume-aware retries (2026-11-30).
 *
 * Why: Myah starts a photo upload, puts the phone down, Android
 * suspends the TWA — the TCP connection dies, the server aborts,
 * and a plain fetch surfaces "Failed to fetch" with the photo
 * lost. This helper retries network throws and 5xx responses with
 * backoff, and — the important part — defers the next attempt
 * until the app is visible again, so waking the phone is what
 * resumes the upload. 4xx responses are never retried (the server
 * already gave a real answer).
 *
 * Callers pass the same init (including the same Idempotency-Key
 * header) for every attempt; the server dedupes on that key, so a
 * retry after a mid-upload drop cannot double-store the file.
 * FormData bodies are safe to re-send.
 */

export interface UploadRetryOptions {
  /** Total attempts including the first. Default 3. */
  attempts?: number;
  /** First backoff delay; doubles each retry. Default 1000ms. */
  baseDelayMs?: number;
  /** Injectable for tests. */
  fetchImpl?: typeof fetch;
  /** Injectable for tests. */
  isHidden?: () => boolean;
  /** Injectable for tests. Resolves when the app is visible. */
  waitForVisible?: () => Promise<void>;
  /** Injectable for tests. */
  sleep?: (ms: number) => Promise<void>;
  /** Called before each retry (attempt number, 2-based). */
  onRetry?: (attempt: number) => void;
}

function defaultIsHidden(): boolean {
  return typeof document !== "undefined" && document.visibilityState === "hidden";
}

function defaultWaitForVisible(): Promise<void> {
  if (!defaultIsHidden()) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("focus", onVis);
      resolve();
    };
    const onVis = () => {
      if (!defaultIsHidden()) done();
    };
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("focus", onVis);
  });
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function fetchWithUploadRetry(
  input: RequestInfo | URL,
  init: RequestInit,
  options: UploadRetryOptions = {}
): Promise<Response> {
  const attempts = Math.max(1, options.attempts ?? 3);
  const baseDelayMs = options.baseDelayMs ?? 1000;
  const doFetch = options.fetchImpl ?? fetch;
  const isHidden = options.isHidden ?? defaultIsHidden;
  const waitForVisible = options.waitForVisible ?? defaultWaitForVisible;
  const sleep = options.sleep ?? defaultSleep;

  let lastError: unknown = null;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    if (attempt > 1) {
      options.onRetry?.(attempt);
      // Backoff first — on a sleeping phone the timer only runs
      // once the device wakes, which is exactly when we want the
      // retry. Then, if the app is still hidden (brief background
      // wake), hold the attempt until it's visible again.
      await sleep(Math.min(baseDelayMs * 2 ** (attempt - 2), 8000));
      if (isHidden()) await waitForVisible();
    }
    try {
      const res = await doFetch(input, init);
      if (res.status >= 500 && attempt < attempts) {
        lastError = new Error(`Upload failed with ${res.status}`);
        continue;
      }
      return res;
    } catch (err) {
      lastError = err;
      if (attempt >= attempts) throw err;
    }
  }
  // Reached only when every attempt returned 5xx.
  throw lastError instanceof Error ? lastError : new Error("Upload failed");
}
