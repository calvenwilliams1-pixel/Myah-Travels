// Mobile Folders surface (/api/m/folders, parity fix slice F).
//
// Folders are the ONE user-managed photo-organization system,
// shared with the desktop Media page (same folders table, same
// media.folder_id). These wrappers reuse lib/folders — the exact
// functions the desktop /api/folders routes call — so a folder
// created on the phone is the same folder on the computer.
//
// Phone scope: folder COUNTS here cover itinerary-photos rows
// only (the Photos screen's library), so counts match the grid.
// Folder CRUD itself is global: deleting a folder unfiles every
// photo in it (desktop softDeleteFolder semantics — files and
// media rows are never deleted, they fall back to unfiled).
//
// Photo groups (media.category) are NOT part of this surface:
// they stay the automatic derived grouping, auto-assigned at
// upload from editor context and editable on both surfaces.

import { z } from "zod";
import { and, eq, isNull, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { media } from "@/drizzle/schema";
import { PHOTO_FOLDER } from "@/lib/itinerary-photos-shared";
import {
  cleanFolderName,
  createFolder,
  flattenFolderTree,
  getFolderById,
  getFolderTreeScoped,
  moveFolder,
  renameFolder,
  softDeleteFolder,
} from "@/lib/folders";
import { MobileApiError } from "./index";
import { parseStrict } from "./portals";

export interface MobileFolder {
  id: number;
  name: string;
  parentId: number | null;
  /** "Japan › Tokyo" — ancestors joined for phone lists/chips. */
  pathLabel: string;
  depth: number;
  /** Live library photos (itinerary-photos) filed directly here. */
  count: number;
}

export interface MobileFolderList {
  folders: MobileFolder[];
  /** Live library photos in no folder. */
  unfiledCount: number;
}

export async function listFoldersForMobile(): Promise<MobileFolderList> {
  const tree = await getFolderTreeScoped(PHOTO_FOLDER);
  const folders = flattenFolderTree(tree).map((f) => ({
    id: f.id,
    name: f.name,
    parentId: f.parentId,
    pathLabel: f.pathLabel,
    depth: f.depth,
    count: f.fileCount,
  }));
  const [row] = await db
    .select({ count: sql<number>`count(*)` })
    .from(media)
    .where(
      and(
        eq(media.folder, PHOTO_FOLDER),
        isNull(media.deletedAt),
        isNull(media.folderId)
      )
    );
  return { folders, unfiledCount: Number(row?.count ?? 0) };
}

function toMobileFolder(
  flat: ReturnType<typeof flattenFolderTree>[number]
): MobileFolder {
  return {
    id: flat.id,
    name: flat.name,
    parentId: flat.parentId,
    pathLabel: flat.pathLabel,
    depth: flat.depth,
    count: flat.fileCount,
  };
}

async function folderPayload(id: number): Promise<MobileFolder> {
  const tree = await getFolderTreeScoped(PHOTO_FOLDER);
  const flat = flattenFolderTree(tree).find((f) => f.id === id);
  if (!flat) {
    throw new MobileApiError(404, "folder_not_found", "That folder is gone.");
  }
  return toMobileFolder(flat);
}

const nameSchema = z
  .string()
  .transform((v) => cleanFolderName(v))
  .refine((v) => v !== null, { message: "Give the folder a name." })
  .transform((v) => v as string);

const parentIdSchema = z.union([z.number().int().positive(), z.null()]);

const createFolderSchema = z
  .object({
    name: nameSchema,
    parentId: parentIdSchema.optional(),
  })
  .strict();
export type CreateFolderInput = z.infer<typeof createFolderSchema>;

export function parseCreateFolder(body: unknown): CreateFolderInput {
  return parseStrict(createFolderSchema, body);
}

export async function createFolderForMobile(
  input: CreateFolderInput
): Promise<{ status: number; payload: unknown }> {
  const parentId = input.parentId ?? null;
  if (parentId !== null) {
    const parent = await getFolderById(parentId);
    if (!parent) {
      throw new MobileApiError(
        400,
        "folder_not_found",
        "That folder is gone. Pick another one.",
        { parentId: "That folder is gone. Pick another one." }
      );
    }
  }
  const [created] = await createFolder({ name: input.name, parentId });
  return { status: 201, payload: { folder: await folderPayload(created.id) } };
}

const updateFolderSchema = z
  .object({
    name: nameSchema.optional(),
    parentId: parentIdSchema.optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: "Nothing to change." });
export type UpdateFolderInput = z.infer<typeof updateFolderSchema>;

export function parseUpdateFolder(body: unknown): UpdateFolderInput {
  return parseStrict(updateFolderSchema, body);
}

export async function updateFolderForMobile(
  id: number,
  input: UpdateFolderInput
): Promise<{ status: number; payload: unknown }> {
  const existing = await getFolderById(id);
  if (!existing) {
    throw new MobileApiError(404, "folder_not_found", "That folder is gone.");
  }
  if (input.name !== undefined) {
    await renameFolder(id, input.name);
  }
  if (input.parentId !== undefined) {
    if (input.parentId !== null) {
      const parent = await getFolderById(input.parentId);
      if (!parent) {
        throw new MobileApiError(
          400,
          "folder_not_found",
          "That folder is gone. Pick another one.",
          { parentId: "That folder is gone. Pick another one." }
        );
      }
    }
    try {
      await moveFolder(id, input.parentId);
    } catch (err) {
      if (err instanceof MobileApiError) throw err;
      throw new MobileApiError(
        400,
        "folder_move_invalid",
        "A folder can't go inside itself.",
        { parentId: "A folder can't go inside itself." }
      );
    }
  }
  return { status: 200, payload: { folder: await folderPayload(id) } };
}

export async function deleteFolderForMobile(
  id: number
): Promise<{ status: number; payload: unknown }> {
  const existing = await getFolderById(id);
  if (!existing) {
    throw new MobileApiError(404, "folder_not_found", "That folder is gone.");
  }
  // Photos survive: softDeleteFolder unfiles every file in this
  // folder and its subfolders, then soft-deletes the folders.
  await softDeleteFolder(id);
  return {
    status: 200,
    payload: { deleted: true, id, name: existing.name },
  };
}
