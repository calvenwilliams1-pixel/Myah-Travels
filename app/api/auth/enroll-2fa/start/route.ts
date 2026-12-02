import { NextRequest, NextResponse } from "next/server";
import {
  AuthError,
  requireSession,
  generateTotpSecret,
  generateTotpUri,
  verifyPassword,
} from "@/lib/auth";
import { startPendingEnrollment } from "@/lib/auth/totp-enrollment";
import {
  clearPasswordChangeAttempts,
  getPasswordChangeLockout,
  recordFailedPasswordChangeAttempt,
} from "@/lib/auth/password-change-attempts";

// Starts TOTP enrolment. The candidate secret is parked server-side
// (lib/auth/totp-enrollment) — the live secret and totpEnabled are NOT
// touched until confirm succeeds, so abandoning setup never turns a
// working 2FA off (bug-hunt pass1-r1 R8).
//
// First-time enrolment (no 2FA yet) needs no extra step: the session
// was just password-authenticated at setup. Re-enrolment (2FA already
// on) requires the current password, so a hijacked session cannot
// replace 2FA outright. Wrong passwords count toward the shared
// 5-try / 15-minute lockout used by password change.

export async function POST(req: NextRequest) { try {
  const user = await requireSession();
  const userId = Number(user.id);

  if (user.totpEnabled) {
    const lockout = getPasswordChangeLockout(userId);
    if (lockout.locked) {
      return NextResponse.json(
        {
          error: `Too many attempts. Try again in ${lockout.remainingMinutes} minutes.`,
          code: "password_locked",
        },
        { status: 429 }
      );
    }
    const body = await req.json().catch(() => ({}));
    const password = typeof body?.password === "string" ? body.password : "";
    if (!password) {
      return NextResponse.json(
        {
          error: "Enter your password to set up 2FA again.",
          code: "password_required",
        },
        { status: 401 }
      );
    }
    const ok = await verifyPassword(password, user.passwordHash);
    if (!ok) {
      const result = recordFailedPasswordChangeAttempt(userId);
      if (result.lockedNow) {
        return NextResponse.json(
          {
            error: "Too many failed attempts. Locked for 15 minutes.",
            code: "password_locked",
          },
          { status: 429 }
        );
      }
      return NextResponse.json(
        {
          error: `That password didn't match. ${result.attemptsRemaining} attempts remaining.`,
          code: "password_incorrect",
        },
        { status: 401 }
      );
    }
    clearPasswordChangeAttempts(userId);
  }

  const secret = generateTotpSecret();
  startPendingEnrollment(userId, secret);
  const otpauthUrl = generateTotpUri(secret, String(user.username));

  return NextResponse.json({ secret, otpauthUrl });
 } catch (e) { if (e instanceof AuthError) { return NextResponse.json({ error: e.message }, { status: e.status }); } throw e; } }
