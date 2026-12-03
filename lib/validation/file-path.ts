/**
 * Uploads file-path shape (Risky fix #58, pass4-uploads R8).
 *
 * The desktop JSON create routes used to accept any string as
 * filePath and store it verbatim; the uploads route authorizes
 * downloads by stored path, so a pasted path to another portal's
 * private document silently re-scoped that file to this portal's
 * members. This pure normalizer defines the accepted shape: the
 * bare uploads-relative path the upload pipelines store
 * ("library/123-guide.pdf"), or the same path with the
 * /api/uploads/ prefix the editor's buildPublicUrl produces.
 * Anything else — absolute paths, traversal, backslashes, URLs,
 * empty/whitespace — is not an uploads file path.
 *
 * Existence and portal ownership are checked server-side in
 * lib/media/validate-file-path.ts; this module stays dependency-
 * free so the zod schemas can use it.
 */

export const UPLOADS_FILE_PATH_INVALID_MESSAGE =
  "That file path isn't valid. Please upload the file again.";

const UPLOADS_PREFIX = "/api/uploads/";

/**
 * Normalize a client-supplied filePath to the canonical bare
 * uploads-relative form the rest of the system stores, or null
 * when the value cannot be an uploads file path.
 */
export function normalizeUploadsFilePath(input: unknown): string | null {
  if (typeof input !== "string") return null;
  let value = input.trim();
  if (value.startsWith(UPLOADS_PREFIX)) {
    value = value.slice(UPLOADS_PREFIX.length);
  }
  if (
    value === "" ||
    value.includes("\\") ||
    value.includes("://") ||
    // Stored upload names are sanitized to [a-zA-Z0-9.-] plus the
    // itinerary-photo base64url alphabet, so a percent sign (raw
    // or an encoded traversal like %2e%2e) is never legitimate.
    value.includes("%") ||
    /[\x00-\x1f\x7f]/.test(value) ||
    value.startsWith("/") ||
    /^[a-zA-Z]:/.test(value)
  ) {
    return null;
  }
  const segments = value.split("/");
  if (segments.some((s) => s === "" || s === "." || s === "..")) {
    return null;
  }
  return segments.join("/");
}
