import { NextRequest, NextResponse } from "next/server";
import { AuthError, requireSession, verifyTotp } from "@/lib/auth";
import {
  clearPendingEnrollment,
  failPendingEnrollment,
  getPendingEnrollment,
} from "@/lib/auth/totp-enrollment";
import { db } from "@/lib/db";
import { users } from "@/drizzle/schema";
import { eq } from "drizzle-orm";

// Confirms TOTP enrolment against the pending secret parked by start
// (lib/auth/totp-enrollment). On success the live secret is swapped in
// one update. 5 wrong codes cancel the pending enrolment, mirroring
// the login pending flow — confirm used to accept unlimited guesses
// (bug-hunt pass1-r1 R8).

export async function POST(req: NextRequest) { try {
  const user = await requireSession();
  const userId = Number(user.id);
  const body = await req.json();
  const code = String(body?.code || "").trim();

  if (!/^\d{6}$/.test(code)) {
    return NextResponse.json({ error: "Invalid code format" }, { status: 400 });
  }

  const pending = getPendingEnrollment(userId);
  if (!pending) {
    return NextResponse.json({ error: "No enrollment in progress" }, { status: 400 });
  }

  const valid = verifyTotp(code, pending.secret);
  if (!valid) {
    const stillPending = failPendingEnrollment(userId);
    return NextResponse.json(
      stillPending
        ? { error: "Code did not match" }
        : {
            error: "Too many incorrect codes. Please start again.",
            code: "enrollment_cancelled",
          },
      { status: 400 }
    );
  }

  await db.update(users)
    .set({ totpSecret: pending.secret, totpEnabled: true })
    .where(eq(users.id, userId));
  clearPendingEnrollment(userId);

  return NextResponse.json({ success: true });
 } catch (e) { if (e instanceof AuthError) { return NextResponse.json({ error: e.message }, { status: e.status }); } throw e; } }
