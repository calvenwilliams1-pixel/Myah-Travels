// Shared server-side attempt store for password changes (bug-hunt
// pass1-r1 R9). Desktop Settings and /m both read and write this one
// store, so the 5-try / 15-minute lockout is shared across surfaces
// and cannot be reset from the browser. (The desktop lockout used to
// live in a client cookie — deletable, so the lockout was optional;
// /m kept its own separate Map, so each surface allowed 5 tries.)
//
// In-memory, single Node process — same pattern as the TOTP pending
// store. A restart clears it; at this scale (two admin accounts, one
// process) that is acceptable.

export const PW_CHANGE_MAX_ATTEMPTS = 5;
export const PW_CHANGE_LOCKOUT_MS = 15 * 60 * 1000;

interface PwAttempts {
  count: number;
  lockedUntil?: number;
}

const pwAttempts = new Map<number, PwAttempts>();

function currentRecord(userId: number): PwAttempts {
  const record = pwAttempts.get(userId) ?? { count: 0 };
  // An expired lock means a fresh start.
  if (record.lockedUntil && record.lockedUntil <= Date.now()) {
    const fresh: PwAttempts = { count: 0 };
    pwAttempts.set(userId, fresh);
    return fresh;
  }
  return record;
}

/** Is this user locked out right now, and for how many whole minutes? */
export function getPasswordChangeLockout(userId: number): {
  locked: boolean;
  remainingMinutes: number;
} {
  const record = currentRecord(userId);
  if (record.lockedUntil && record.lockedUntil > Date.now()) {
    return {
      locked: true,
      remainingMinutes: Math.ceil((record.lockedUntil - Date.now()) / 60000),
    };
  }
  return { locked: false, remainingMinutes: 0 };
}

/**
 * Record one wrong current-password try. Returns lockedNow=true when
 * this try trips the lockout, otherwise how many tries remain.
 */
export function recordFailedPasswordChangeAttempt(userId: number): {
  lockedNow: boolean;
  attemptsRemaining: number;
} {
  const record = currentRecord(userId);
  const newCount = record.count + 1;
  if (newCount >= PW_CHANGE_MAX_ATTEMPTS) {
    pwAttempts.set(userId, {
      count: 0,
      lockedUntil: Date.now() + PW_CHANGE_LOCKOUT_MS,
    });
    return { lockedNow: true, attemptsRemaining: 0 };
  }
  pwAttempts.set(userId, { count: newCount });
  return {
    lockedNow: false,
    attemptsRemaining: PW_CHANGE_MAX_ATTEMPTS - newCount,
  };
}

/** A successful change clears the counter. */
export function clearPasswordChangeAttempts(userId: number): void {
  pwAttempts.set(userId, { count: 0 });
}

/** Test seam: clear one user's attempt record. */
export function resetPasswordAttempts(userId: number): void {
  pwAttempts.delete(userId);
}
