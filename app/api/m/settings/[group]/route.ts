import { NextRequest } from "next/server";
import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { media } from "@/drizzle/schema";
import { MobileApiError, withIdempotency } from "@/lib/mobile-api";
import {
  checkJsonContentType,
  checkOrigin,
  mobileError,
  mobileJson,
  requireIdempotencyKey,
  requireMobileAuth,
} from "@/lib/mobile-api/http";
import {
  getSettingsGroupForMobile,
  parseSettingsPatch,
  patchSettingsComposite,
} from "@/lib/mobile-api/settings";
import { isSettingsGroup, type SettingsGroup } from "@/lib/settings/groups";
import { isWelcomePhotoAllowed } from "@/lib/welcome-server";

export const dynamic = "force-dynamic";

// PATCH rate limit: revalidate-all is the only expensive part of
// a settings save, so cap saves at ~10/minute per session.
const patchHits = new Map<number, number[]>();
function checkPatchRateLimit(userId: number): void {
  const now = Date.now();
  const hits = (patchHits.get(userId) ?? []).filter((t) => now - t < 60_000);
  if (hits.length >= 10) {
    throw new MobileApiError(
      429,
      "rate_limited",
      "Too many saves in a row. Wait a moment and try again."
    );
  }
  hits.push(now);
  patchHits.set(userId, hits);
}

function requireGroup(group: string): SettingsGroup {
  if (!isSettingsGroup(group)) {
    throw new MobileApiError(404, "not_found", "Something went wrong. Please try again.");
  }
  return group;
}

/** One settings group as the phone editor sees it. */
export async function GET(
  _req: NextRequest,
  { params }: { params: { group: string } }
) {
  try {
    await requireMobileAuth();
    const group = requireGroup(params.group);
    return mobileJson(getSettingsGroupForMobile(group));
  } catch (err) {
    return mobileError(err);
  }
}

/**
 * Resolve a logo mediaId to its stored path, checking the row is
 * a live image that is safe to make public (never a client-trip
 * photo — the same allowlist as the welcome hero). Runs before
 * the idempotent write, like the welcome photo check.
 */
async function resolveLogoPath(mediaId: number | null): Promise<string> {
  if (mediaId === null) return "";
  const rows = await db.select().from(media).where(eq(media.id, mediaId)).limit(1);
  const row = rows[0];
  if (!row || row.deletedAt) {
    throw new MobileApiError(400, "validation", "That logo isn't available.", {
      mediaId: "That logo isn't available. Pick a different one.",
    });
  }
  if (!row.fileType?.startsWith("image/")) {
    throw new MobileApiError(400, "validation", "That isn't an image.", {
      mediaId: "That isn't an image. Pick a different one.",
    });
  }
  const stored = `/api/uploads/${row.filePath}`;
  if (!(await isWelcomePhotoAllowed(stored))) {
    throw new MobileApiError(400, "validation", "That photo can't be your logo.", {
      mediaId:
        "This photo is on a client trip, so it can't be your logo. Pick a different one.",
    });
  }
  return stored;
}

/**
 * Save one settings group. baseHash guards against a concurrent
 * edit on another device (409 + latest); writes are diff-only,
 * so untouched keys — including desktop-only values — survive
 * byte-for-byte.
 */
export async function PATCH(
  req: NextRequest,
  { params }: { params: { group: string } }
) {
  try {
    checkOrigin(req);
    const user = await requireMobileAuth();
    const key = requireIdempotencyKey(req);
    checkJsonContentType(req);
    const group = requireGroup(params.group);
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      throw new MobileApiError(400, "bad_request", "Something went wrong. Please try again.");
    }
    const input = parseSettingsPatch(group, body);
    checkPatchRateLimit(user.id);

    let resolvedLogoPath: string | undefined;
    if (group === "logo") {
      resolvedLogoPath = await resolveLogoPath(
        (input as { mediaId: number | null }).mediaId
      );
    }

    const result = withIdempotency({
      key,
      endpoint: `PATCH /api/m/settings/${group}`,
      userId: user.id,
      body: input,
      execute: (tx) => patchSettingsComposite(tx, group, input, user.id, resolvedLogoPath),
    });

    const payload = result.payload as { changed?: string[] } | null;
    if (result.status === 200 && payload?.changed && payload.changed.length > 0) {
      revalidatePath("/", "layout");
    }

    return mobileJson(result.payload, result.status, {
      ...(result.replayed ? { "Idempotency-Replayed": "true" } : {}),
    });
  } catch (err) {
    return mobileError(err);
  }
}
