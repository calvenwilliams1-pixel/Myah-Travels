import { NextRequest, NextResponse } from "next/server";
import { AuthError, requireAuth } from "@/lib/auth";
import { PhotoError, processItineraryPhoto } from "@/lib/itinerary-photos";

export const dynamic = "force-dynamic";

/**
 * Upload one segment/stay photo (multipart, field "file"). Processes
 * to WebP variants and returns the stored relative path; the editor
 * persists it via the normal segment/stay save. Does not write any
 * itinerary row. Optional form fields "kind" (editor context enum)
 * and "label" (current stay name / segment title) file the photo
 * into the saved-photo library — see lib/itinerary-photos-shared.
 */
export async function POST(req: NextRequest) {
  try {
    await requireAuth();
    const form = await req.formData().catch(() => null);
    const file = form?.get("file");
    if (!form || !(file instanceof File)) {
      return NextResponse.json({ error: "Pick a photo first." }, { status: 422 });
    }
    const buffer = Buffer.from(await file.arrayBuffer());
    const result = await processItineraryPhoto(buffer, file.name, {
      kind: form.get("kind"),
      label: form.get("label"),
    });
    return NextResponse.json(result, { status: 201 });
  } catch (e) {
    if (e instanceof AuthError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    if (e instanceof PhotoError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    console.error("[api/itinerary-photos] unexpected error", e);
    return NextResponse.json(
      { error: "That photo could not be saved. Please try again." },
      { status: 500 }
    );
  }
}
