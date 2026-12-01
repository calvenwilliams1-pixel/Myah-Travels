"use server";

import { revalidatePath } from "next/cache";
import { requireAuth } from "@/lib/auth";
import { saveFile, addMediaRecord, softDeleteMedia, updateMediaRecord } from "@/lib/media";
import { PhotoError, processItineraryPhoto } from "@/lib/itinerary-photos";
import { logActivity } from "@/lib/logging";

export async function uploadMediaAction(formData: FormData) {
  const user = await requireAuth();

  const file = formData.get("file") as File;
  const folder = (formData.get("folder") as string) || "general";
  const altText = (formData.get("altText") as string) || "";
  const caption = (formData.get("caption") as string) || "";
  const category = (formData.get("category") as string) || "other";

  if (!file) {
    throw new Error("No file provided");
  }

  // Add-photo parity (parity pass, 2026-12-01): images go through
  // the same pipeline as the phone's Add photo — variants,
  // library category, media row — so a desktop upload lands in
  // the saved-photo library exactly like a phone one. Other files
  // keep the plain save path.
  if (file.type?.startsWith("image/")) {
    let processed;
    try {
      const buffer = Buffer.from(await file.arrayBuffer());
      processed = await processItineraryPhoto(buffer, file.name, { category });
    } catch (err) {
      if (err instanceof PhotoError) throw new Error(err.message);
      throw err;
    }
    if (caption || altText) {
      await updateMediaRecord(processed.id, {
        ...(caption ? { caption } : {}),
        ...(altText ? { altText } : {}),
      });
    }
    await logActivity({
      userId: Number(user.id),
      actionType: "upload",
      entityType: "media",
      entityId: processed.id,
      details: `Uploaded: ${file.name}`,
    });
    revalidatePath("/admin/media");
    return;
  }

  const result = await saveFile(file, folder);

  if (!result.success) {
    throw new Error(result.error || "Upload failed");
  }

  const record = await addMediaRecord({
    filePath: result.filePath!,
    fileName: file.name,
    fileType: result.fileType || file.type,
    fileSize: file.size,
    folder,
    altText,
    caption,
  });

  await logActivity({
    userId: Number(user.id),
    actionType: "upload",
    entityType: "media",
    entityId: record[0]?.id,
    details: `Uploaded: ${file.name}`,
  });

  revalidatePath("/admin/media");
}

export async function deleteMediaAction(formData: FormData) {
  const user = await requireAuth();

  const id = Number(formData.get("id"));

  if (!id) {
    throw new Error("No media ID provided");
  }

  const result = await softDeleteMedia(id);

  if (!result.success) {
    throw new Error(result.error || "Delete failed");
  }

  await logActivity({
    userId: Number(user.id),
    actionType: "delete",
    entityType: "media",
    entityId: id,
    details: "Soft deleted media",
  });

  revalidatePath("/admin/media");
}

export async function updateMediaAction(
  id: number,
  data: { altText?: string; caption?: string; folder?: string }
) {
  const user = await requireAuth();

  await updateMediaRecord(id, data);

  await logActivity({
    userId: Number(user.id),
    actionType: "update",
    entityType: "media",
    entityId: id,
    details: "Updated media metadata",
  });

  revalidatePath("/admin/media");
  return { success: true };
}
