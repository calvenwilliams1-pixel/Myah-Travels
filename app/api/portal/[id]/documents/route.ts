import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { requireAuth } from "@/lib/auth";
import { db } from "@/lib/db";
import { idempotencyKeys } from "@/drizzle/schema";
import { MobileApiError } from "@/lib/mobile-api";
import {
  hashUpload,
  listRemovedDocumentsForPortal,
  purgeExpiredDocumentTombstones,
  uploadDocumentComposite,
} from "@/lib/mobile-api/documents";
import { getPortalById, getPortalDocuments } from "@/lib/portal";
import { portalApiError, requireDesktopIdempotencyKey } from "@/lib/portal/api-errors";

export const dynamic = "force-dynamic";

/**
 * Desktop private documents (parity pass, 2026-12-01): the same
 * composites the phone uses. These are confirmations/vouchers only
 * travellers on the trip can open — never shown on the wall.
 */
export async function GET(
  _req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    await requireAuth();
    const portalId = Number(params.id);
    const portal = await getPortalById(portalId);
    if (!portal || portal.deletedAt) {
      return NextResponse.json({ error: "That trip portal is gone." }, { status: 404 });
    }
    const [documents, removed] = await Promise.all([
      getPortalDocuments(portalId),
      listRemovedDocumentsForPortal(portalId),
    ]);
    return NextResponse.json({
      documents: documents.map((d) => ({
        id: d.id,
        title: d.title,
        fileName: d.fileName,
        fileType: d.fileType,
        filePath: d.filePath,
        uploadedAt: d.uploadedAt,
      })),
      removed,
    });
  } catch (e) {
    return portalApiError(e);
  }
}

/** Upload a document (multipart); idempotency hash covers the bytes. */
export async function POST(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const user = await requireAuth();
    const key = requireDesktopIdempotencyKey(req);
    const portalId = Number(params.id);
    const endpoint = `POST /api/portal/${portalId}/documents`;

    const form = await req.formData().catch(() => null);
    const file = form?.get("file");
    if (!form || !(file instanceof File)) {
      throw new MobileApiError(422, "validation_failed", "Pick a photo or PDF first.");
    }
    const title = form.get("title");
    const acknowledgeNotId = form.get("acknowledgeNotId") === "true";

    const bytes = Buffer.from(await file.arrayBuffer());
    const requestHash = hashUpload(bytes, portalId, file.name);

    const existing = await db
      .select()
      .from(idempotencyKeys)
      .where(and(
        eq(idempotencyKeys.key, key),
        eq(idempotencyKeys.endpoint, endpoint),
        eq(idempotencyKeys.userId, Number(user.id))
      ))
      .limit(1);
    if (existing.length > 0) {
      if (existing[0].requestHash !== requestHash) {
        throw new MobileApiError(
          409,
          "idempotency_conflict",
          "Something went wrong saving. Please try again."
        );
      }
      return NextResponse.json(
        existing[0].responseJson ? JSON.parse(existing[0].responseJson) : null,
        {
          status: existing[0].status ?? 201,
          headers: { "Idempotency-Replayed": "true" },
        }
      );
    }

    const result = await uploadDocumentComposite({
      portalId,
      file,
      title: typeof title === "string" ? title : undefined,
      acknowledgeNotId,
    });

    if (result.status >= 200 && result.status < 300) {
      await db
        .insert(idempotencyKeys)
        .values({
          key,
          endpoint,
          requestHash,
          userId: Number(user.id),
          responseJson: JSON.stringify(result.payload),
          status: result.status,
        })
        .onConflictDoNothing();
    }
    purgeExpiredDocumentTombstones().catch(() => {});
    return NextResponse.json(result.payload, { status: result.status });
  } catch (e) {
    return portalApiError(e);
  }
}
