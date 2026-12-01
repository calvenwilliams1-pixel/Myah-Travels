import { NextRequest, NextResponse } from "next/server";
import { AuthError, requireAuth } from "@/lib/auth";
import { LogoError, processLogoUpload } from "@/lib/settings/logo-upload";

/**
 * Desktop logo upload (parity pass, 2026-12-01): the same
 * processLogoUpload the phone uses (magic-byte check, 800×320
 * WebP into brand/). Returns the stored path for the settings
 * form's hidden logo_path input — nothing is saved until the form
 * itself saves.
 */
export async function POST(req: NextRequest) {
  try {
    await requireAuth();
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    throw error;
  }

  let formData: FormData;
  try {
    formData = await req.formData();
  } catch {
    return NextResponse.json({ error: "Pick a logo first." }, { status: 400 });
  }
  const file = formData.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json({ error: "Pick a logo first." }, { status: 400 });
  }

  try {
    const buffer = Buffer.from(await file.arrayBuffer());
    const processed = await processLogoUpload(buffer, file.name || "logo");
    return NextResponse.json({ path: `/api/uploads/${processed.path}` });
  } catch (error) {
    if (error instanceof LogoError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    console.error("POST /api/settings/logo failed:", error);
    return NextResponse.json({ error: "That logo didn't upload. Try again." }, { status: 500 });
  }
}
