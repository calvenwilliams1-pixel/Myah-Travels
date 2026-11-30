/**
 * Client-side photo downscale before upload (shared by the desktop
 * editor and /m). Orientation is applied via createImageBitmap so
 * sideways phone photos upload upright; the server .rotate() is the
 * safety net. Any failure falls back to the original file.
 */
export async function downscaleImageFile(
  file: File,
  maxDim = 2000,
  quality = 0.85
): Promise<File> {
  try {
    if (!file.type.startsWith("image/")) return file;
    const bitmap = await createImageBitmap(file, {
      imageOrientation: "from-image",
    } as ImageBitmapOptions);
    const { width, height } = bitmap;
    if (Math.max(width, height) <= maxDim) {
      bitmap.close();
      return file;
    }
    const scale = maxDim / Math.max(width, height);
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      bitmap.close();
      return file;
    }
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", quality)
    );
    if (!blob) return file;
    const name = file.name.replace(/\.[^.]+$/, "") + ".jpg";
    return new File([blob], name, { type: "image/jpeg" });
  } catch {
    return file;
  }
}
