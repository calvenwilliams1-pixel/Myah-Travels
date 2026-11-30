import { NextRequest } from "next/server";
import { MobileApiError } from "@/lib/mobile-api";
import {
  checkJsonContentType,
  checkOrigin,
  mobileError,
  mobileJson,
  requireIdempotencyKey,
  requireMobileAuth,
} from "@/lib/mobile-api/http";
import { withIdempotencyAsync } from "@/lib/mobile-api/people";
import {
  getInquiryDetailForMobile,
  parsePatchInquiry,
  patchInquiryForMobile,
} from "@/lib/mobile-api/clients";

export const dynamic = "force-dynamic";

function parseId(raw: string): number {
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) {
    throw new MobileApiError(404, "not_found", "Inquiry not found.");
  }
  return id;
}

export async function GET(
  _req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    await requireMobileAuth();
    const result = await getInquiryDetailForMobile(parseId(params.id));
    return mobileJson(result);
  } catch (err) {
    return mobileError(err);
  }
}

/** Field-level update: {status} XOR {notes}, optional expectedUpdatedAt. */
export async function PATCH(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    checkJsonContentType(req);
    checkOrigin(req);
    const user = await requireMobileAuth();
    const key = requireIdempotencyKey(req);
    const id = parseId(params.id);

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      throw new MobileApiError(400, "bad_request", "Something went wrong. Please try again.");
    }
    const input = parsePatchInquiry(body);

    const result = await withIdempotencyAsync({
      key,
      endpoint: `PATCH /api/m/inquiries/${id}`,
      userId: user.id,
      body: input,
      execute: () => patchInquiryForMobile(id, input),
    });

    return mobileJson(result.payload, result.status, {
      ...(result.replayed ? { "Idempotency-Replayed": "true" } : {}),
    });
  } catch (err) {
    return mobileError(err);
  }
}
