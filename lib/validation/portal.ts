import { z } from "zod";
import {
  normalizeUploadsFilePath,
  UPLOADS_FILE_PATH_INVALID_MESSAGE,
} from "./file-path";

const CONTENT_TYPES = ["pdf", "image", "text"] as const;
const CATEGORIES = ["guide", "checklist", "faq", "alert", "document", "other"] as const;

/**
 * filePath shape (Risky fix #58, pass4-uploads R8): only the bare
 * uploads-relative path the upload pipelines store, or its
 * /api/uploads/ prefixed form — normalized to the bare form here
 * so every stored value is canonical. Traversal, absolute paths,
 * backslashes and URLs are refused at parse time; existence and
 * portal ownership are enforced in the lib insert functions
 * (lib/media/validate-file-path.ts).
 */
const FilePathSchema = z
  .string()
  .transform((value, ctx) => {
    const normalized = normalizeUploadsFilePath(value);
    if (normalized === null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: UPLOADS_FILE_PATH_INVALID_MESSAGE,
      });
      return z.NEVER;
    }
    return normalized;
  })
  .optional();

export const AddLibraryItemSchema = z.object({
  title: z.string().min(1, "Title is required"),
  description: z.string().optional(),
  type: z.enum(CONTENT_TYPES),
  category: z.enum(CATEGORIES).optional(),
  filePath: FilePathSchema,
  textContent: z.string().optional(),
});

export const AttachLibraryItemSchema = z.object({
  contentLibraryId: z.number(),
});

export const AddPortalSpecificItemSchema = z.object({
  title: z.string().min(1, "Title is required"),
  description: z.string().optional(),
  type: z.enum(CONTENT_TYPES),
  category: z.enum(CATEGORIES).optional(),
  filePath: FilePathSchema,
  textContent: z.string().optional(),
  // Card vs full on the client wall (parity pass, 2026-12-01);
  // addPortalSpecificItem defaults per type when omitted, and the
  // shared resolver forces PDFs to card at read time regardless.
  displayMode: z.enum(["card", "full"]).optional(),
});

export const ReorderItemsSchema = z.object({
  orderedIds: z.array(z.number()),
});
