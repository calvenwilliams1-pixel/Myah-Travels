import fs from "fs/promises";
import path from "path";
import { inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { portalDocuments } from "@/drizzle/schema";
import {
  normalizeUploadsFilePath,
  UPLOADS_FILE_PATH_INVALID_MESSAGE,
} from "@/lib/validation/file-path";

/**
 * Server-side filePath validation for the desktop JSON create
 * routes (Risky fix #58, pass4-uploads R8).
 *
 * AddLibraryItem / AddPortalSpecificItem used to insert whatever
 * filePath string arrived. The uploads route authorizes downloads
 * by stored path (exact stored-form match since fix #5), so an
 * item pointing at another portal's portal-documents file made
 * that private document downloadable by this portal's members.
 * The UI only ever sends paths it just uploaded (desktop library
 * and wall modals upload first, then post the returned path), so
 * a legitimate filePath always names an existing uploads file.
 *
 * Portal documents are NOT namespaced by portal on disk — every
 * private document lands flat in portal-documents/ and ownership
 * lives only in the portal_documents row — so ownership is
 * checked against that table, not the path shape. A file under
 * portal-documents/ with no owning row is treated as private:
 * its trip cannot be proven.
 *
 * Shared/general areas (library/, portal/, portal-wall/,
 * general/, itinerary-photos/, …) stay usable by both scopes:
 * the library and the photo pool are shared by design, and the
 * desktop office-file wall flow uploads to portal/ then posts
 * the path.
 */

const UPLOADS_DIR =
  process.env.UPLOADS_DIR || path.join(process.cwd(), "data", "uploads");

export const FILE_PATH_INVALID = UPLOADS_FILE_PATH_INVALID_MESSAGE;
export const FILE_PATH_NOT_FOUND =
  "That file could not be found. Please upload it again.";
export const FILE_PATH_PRIVATE =
  "That file is one of a trip's private documents, so it can't be added here.";

export class FilePathValidationError extends Error {
  status = 400;
  constructor(message: string) {
    super(message);
    this.name = "FilePathValidationError";
  }
}

export type UploadsFileScope =
  | { kind: "library" }
  | { kind: "portal"; portalId: number };

/**
 * Every stored form a reference to this file may take: bare
 * relative path and /api/uploads/-prefixed, base path and each
 * derived variant. Mirrors storedFormsFor in the uploads route
 * (app/api/uploads/[...path]/route.ts) so ownership matching
 * sees exactly what download authorization sees.
 */
function storedFormsFor(rel: string): string[] {
  const base = rel.replace(/-(2400|1100|320)\.webp$/, ".webp");
  const rels = new Set<string>([rel, base]);
  if (base.endsWith(".webp")) {
    for (const suffix of ["-2400", "-1100", "-320"]) {
      rels.add(base.replace(/\.webp$/, `${suffix}.webp`));
    }
  }
  const forms: string[] = [];
  for (const r of rels) forms.push(r, `/api/uploads/${r}`);
  return forms;
}

/**
 * Validate a client-supplied filePath for a library or
 * portal-specific create/update. Returns the canonical bare
 * uploads-relative path to store; throws FilePathValidationError
 * (400, plain words) for anything else. Nothing is written here.
 */
export async function validateUploadsFilePath(
  filePath: string,
  scope: UploadsFileScope
): Promise<string> {
  const rel = normalizeUploadsFilePath(filePath);
  if (rel === null) {
    throw new FilePathValidationError(FILE_PATH_INVALID);
  }

  // Containment, defense in depth (the normalizer already
  // rejects traversal): the resolved path must stay inside the
  // uploads root, exactly like the uploads serving route.
  const realRoot = path.resolve(UPLOADS_DIR);
  const realFile = path.resolve(path.join(UPLOADS_DIR, rel));
  if (!realFile.startsWith(realRoot + path.sep)) {
    throw new FilePathValidationError(FILE_PATH_INVALID);
  }

  try {
    const stat = await fs.stat(realFile);
    if (!stat.isFile()) throw new Error("not a file");
  } catch {
    throw new FilePathValidationError(FILE_PATH_NOT_FOUND);
  }

  // Private-document ownership. A library item is global — it
  // must never reference any trip's private documents. A
  // portal-specific item may reference its own trip's documents,
  // never another trip's.
  const docRows = await db
    .select({ portalId: portalDocuments.portalId })
    .from(portalDocuments)
    .where(inArray(portalDocuments.filePath, storedFormsFor(rel)));

  if (docRows.length > 0) {
    const ownPortalOnly =
      scope.kind === "portal" &&
      docRows.every((r) => r.portalId === scope.portalId);
    if (!ownPortalOnly) {
      throw new FilePathValidationError(FILE_PATH_PRIVATE);
    }
  } else if (rel.startsWith("portal-documents/")) {
    throw new FilePathValidationError(FILE_PATH_PRIVATE);
  }

  return rel;
}
