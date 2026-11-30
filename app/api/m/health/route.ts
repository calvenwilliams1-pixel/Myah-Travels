import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { mobileError, mobileJson } from "@/lib/mobile-api/http";

export const dynamic = "force-dynamic";

/**
 * Cheap reachability probe for the phone app: distinguishes "no
 * internet" from "can't reach MyCalTravels" and drives the resume
 * ping. No auth (it reveals nothing but liveness), no-store.
 */
export async function GET() {
  try {
    db.run(sql`SELECT 1`);
    return mobileJson({ ok: true });
  } catch (err) {
    return mobileError(err);
  }
}
