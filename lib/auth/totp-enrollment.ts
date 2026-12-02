// Pending TOTP enrolment store (bug-hunt pass1-r1 R8).
//
// Starting enrolment used to write the new secret straight onto the
// user row with totpEnabled=false, so merely opening the enrolment
// page turned a working 2FA off — abandoning setup left the account
// password-only, and confirm accepted unlimited guesses.
//
// Now the candidate secret lives here, in memory, keyed by user. The
// live secret + totpEnabled stay untouched until a correct code
// confirms, at which point confirm swaps them in one update.
// Abandoning (or restarting the process) just drops the pending
// entry — the old 2FA keeps working.
//
// In-memory, single Node process — same pattern as the login
// pending-TOTP store in lib/auth/index.ts and the password-change
// attempt store. 5 wrong codes cancel the pending enrolment,
// mirroring the login pending flow's 5-attempt cap. The 10-minute
// window is longer than login's 5 because enrolment involves
// scanning a QR code (and possibly installing an authenticator app).

export const TOTP_ENROLL_TTL_MS = 10 * 60 * 1000;
export const TOTP_ENROLL_MAX_ATTEMPTS = 5;

interface PendingEnrollment {
  secret: string;
  expiresAt: number;
  attempts: number;
}

const pendingEnrollments = new Map<number, PendingEnrollment>();

/** Park a candidate secret for this user, replacing any earlier one. */
export function startPendingEnrollment(userId: number, secret: string): void {
  pendingEnrollments.set(userId, {
    secret,
    expiresAt: Date.now() + TOTP_ENROLL_TTL_MS,
    attempts: 0,
  });
}

/** The pending enrolment, or null when there is none (or it expired). */
export function getPendingEnrollment(userId: number): { secret: string } | null {
  const pending = pendingEnrollments.get(userId);
  if (!pending) return null;
  if (pending.expiresAt < Date.now()) {
    pendingEnrollments.delete(userId);
    return null;
  }
  return { secret: pending.secret };
}

/**
 * Record a failed code attempt. Returns true while the enrolment is
 * still pending; false once the attempt cap cancels it.
 */
export function failPendingEnrollment(userId: number): boolean {
  const pending = pendingEnrollments.get(userId);
  if (!pending) return false;
  pending.attempts += 1;
  if (pending.attempts >= TOTP_ENROLL_MAX_ATTEMPTS) {
    pendingEnrollments.delete(userId);
    return false;
  }
  return true;
}

/** Drop the pending enrolment (confirmed, or cancelled). */
export function clearPendingEnrollment(userId: number): void {
  pendingEnrollments.delete(userId);
}

/** Test seam: clear one user's pending enrolment. */
export function resetPendingEnrollment(userId: number): void {
  pendingEnrollments.delete(userId);
}
