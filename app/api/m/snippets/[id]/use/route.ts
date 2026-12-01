import { NextRequest } from "next/server";
import { useSnippetComposite } from "@/lib/mobile-api/itinerary-tools";
import {
  checkOrigin,
  mobileError,
  mobileJson,
  requireMobileAuth,
} from "@/lib/mobile-api/http";

export const dynamic = "force-dynamic";

/** Mark a saved note as used (keeps the most-used on top). */
export async function POST(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    checkOrigin(req);
    await requireMobileAuth();
    const result = await useSnippetComposite(Number(params.id));
    return mobileJson(result.payload, result.status);
  } catch (err) {
    return mobileError(err);
  }
}
